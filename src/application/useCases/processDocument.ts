import { createHash } from 'node:crypto';

import type { DocumentRecord, DocumentStatus } from '../../domain/document.js';
import {
  DocumentContentError,
  assertUsableDocumentText,
  validateDocumentType,
} from '../../domain/documentContent.js';
import {
  DocumentNotFoundError,
  DocumentProcessingFailure,
  InvalidDocumentStatusError,
} from '../../domain/errors.js';
import type {
  DocumentRepository,
  EmbeddingProvider,
  EmbeddingStore,
  NewChunkEmbedding,
} from '../ports/index.js';
import type { ChunkingService, DocumentChunk } from '../services/chunker.js';
import { chunkMetadata } from '../services/chunker.js';

export const DEFAULT_PROCESSABLE_STATUSES: readonly DocumentStatus[] = ['PENDING', 'FAILED'];

export const SAFE_PROCESSING_MESSAGES = {
  INVALID_DOCUMENT: 'Stored document content is invalid or unsupported',
  EMBEDDING_PROVIDER_FAILED: 'Embedding provider failed to process the document',
  EMBEDDING_TIMEOUT: 'Embedding provider timed out',
  INVALID_EMBEDDING_DIMENSIONS: 'Embedding provider returned an invalid vector',
  PERSISTENCE_FAILED: 'Document chunks could not be persisted',
  PROCESSING_FAILED: 'Document processing failed',
} as const;

export interface ProcessDocumentConfig {
  chunker: ChunkingService;
  embeddingProvider: EmbeddingProvider;
  batchSize?: number;
  timeoutMs?: number;
  expectedDimensions?: number;
}

export interface ProcessDocumentOptions {
  allowedStatuses?: readonly DocumentStatus[];
}

function failure(
  code: keyof typeof SAFE_PROCESSING_MESSAGES,
): DocumentProcessingFailure {
  return new DocumentProcessingFailure(code, SAFE_PROCESSING_MESSAGES[code]);
}

function isTimeout(error: unknown, signal: AbortSignal): boolean {
  return (
    signal.aborted ||
    (error instanceof Error && error.name === 'TimeoutError')
  );
}

export class ProcessDocument {
  private readonly batchSize: number;
  private readonly timeoutMs: number;
  private readonly expectedDimensions: number;

  constructor(
    private readonly documents: DocumentRepository,
    private readonly embeddings: EmbeddingStore,
    private readonly config: ProcessDocumentConfig,
  ) {
    this.batchSize = config.batchSize ?? 16;
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.expectedDimensions = config.expectedDimensions ?? 768;
  }

  async execute(
    documentId: string,
    options: ProcessDocumentOptions = {},
  ): Promise<DocumentRecord> {
    const document = await this.documents.findById(documentId);
    if (!document) {
      throw new DocumentNotFoundError(documentId);
    }

    const allowedStatuses = options.allowedStatuses ?? DEFAULT_PROCESSABLE_STATUSES;
    if (!allowedStatuses.includes(document.status)) {
      throw new InvalidDocumentStatusError(document.status, allowedStatuses);
    }

    await this.documents.update(document.id, {
      status: 'PROCESSING',
      chunkCount: 0,
      errorCode: null,
      errorMessage: null,
      processedAt: null,
      expectedStatus: document.status,
    });

    try {
      this.validateStoredDocument(document);
      await this.clearPreviousChunks(document.id);
      const chunks = this.config.chunker.chunk(document.rawText);
      if (chunks.length === 0) {
        throw failure('INVALID_DOCUMENT');
      }

      const vectors = await this.embedChunks(chunks);
      const persistable = chunks.map((chunk, index): NewChunkEmbedding => ({
        ordinal: chunk.ordinal,
        content: chunk.content,
        metadata: chunkMetadata(chunk),
        vector: vectors[index] ?? [],
      }));

      await this.persist(document.id, persistable);

      return await this.persistDocumentsUpdate(document.id, {
        status: 'READY',
        chunkCount: persistable.length,
        errorCode: null,
        errorMessage: null,
        processedAt: new Date(),
        expectedStatus: 'PROCESSING',
      });
    } catch (error) {
      const safeFailure = this.toSafeFailure(error);
      await this.cleanupAfterFailure(document.id);
      await this.markFailed(document.id, safeFailure);
      throw safeFailure;
    }
  }

  private validateStoredDocument(document: DocumentRecord): void {
    try {
      validateDocumentType(document.filename, document.mimeType);
      assertUsableDocumentText(document.rawText);
    } catch (error) {
      if (error instanceof DocumentContentError) {
        throw failure('INVALID_DOCUMENT');
      }
      throw error;
    }

    if (this.config.embeddingProvider.dimensions !== this.expectedDimensions) {
      throw failure('INVALID_EMBEDDING_DIMENSIONS');
    }

    const checksum = createHash('sha256').update(document.rawText, 'utf8').digest('hex');
    if (
      document.checksum !== checksum ||
      document.sizeBytes !== Buffer.byteLength(document.rawText, 'utf8')
    ) {
      throw failure('INVALID_DOCUMENT');
    }
  }

  private async clearPreviousChunks(documentId: string): Promise<void> {
    try {
      await this.embeddings.replaceDocumentEmbeddings(
        documentId,
        this.config.embeddingProvider.model,
        this.expectedDimensions,
        [],
      );
    } catch (error) {
      if (error instanceof DocumentProcessingFailure) {
        throw error;
      }
      throw failure('PERSISTENCE_FAILED');
    }
  }

  private async embedChunks(chunks: DocumentChunk[]): Promise<number[][]> {
    const signal = AbortSignal.timeout(this.timeoutMs);
    const vectors: number[][] = [];

    for (let index = 0; index < chunks.length; index += this.batchSize) {
      const batch = chunks.slice(index, index + this.batchSize);
      let result: number[][];

      try {
        result = await this.config.embeddingProvider.embed(
          batch.map((chunk) => ({
            text: chunk.content,
            kind: 'document' as const,
            title: chunk.headingPath.at(-1),
          })),
          { signal },
        );
      } catch (error) {
        throw isTimeout(error, signal)
          ? failure('EMBEDDING_TIMEOUT')
          : failure('EMBEDDING_PROVIDER_FAILED');
      }

      if (result.length !== batch.length) {
        throw failure('INVALID_EMBEDDING_DIMENSIONS');
      }

      for (const vector of result) {
        if (
          vector.length !== this.expectedDimensions ||
          vector.some((value) => typeof value !== 'number' || !Number.isFinite(value))
        ) {
          throw failure('INVALID_EMBEDDING_DIMENSIONS');
        }
      }

      vectors.push(...result);
    }

    return vectors;
  }

  private async persist(documentId: string, chunks: NewChunkEmbedding[]): Promise<void> {
    try {
      await this.embeddings.replaceDocumentEmbeddings(
        documentId,
        this.config.embeddingProvider.model,
        this.expectedDimensions,
        chunks,
      );
    } catch (error) {
      if (error instanceof DocumentProcessingFailure) {
        throw error;
      }
      throw failure('PERSISTENCE_FAILED');
    }
  }

  private async persistDocumentsUpdate(
    documentId: string,
    input: Parameters<DocumentRepository['update']>[1],
  ): Promise<DocumentRecord> {
    try {
      return await this.documents.update(documentId, input);
    } catch (error) {
      if (error instanceof DocumentProcessingFailure) {
        throw error;
      }
      throw failure('PERSISTENCE_FAILED');
    }
  }

  private toSafeFailure(error: unknown): DocumentProcessingFailure {
    if (error instanceof DocumentProcessingFailure) {
      return error;
    }
    if (error instanceof DocumentContentError) {
      return failure('INVALID_DOCUMENT');
    }
    return failure('PROCESSING_FAILED');
  }

  private async cleanupAfterFailure(documentId: string): Promise<void> {
    try {
      await this.embeddings.replaceDocumentEmbeddings(
        documentId,
        this.config.embeddingProvider.model,
        this.expectedDimensions,
        [],
      );
    } catch {
      // The failure path must not hide the original, safe processing error.
    }
  }

  private async markFailed(
    documentId: string,
    safeFailure: DocumentProcessingFailure,
  ): Promise<void> {
    try {
      await this.documents.update(documentId, {
        status: 'FAILED',
        chunkCount: 0,
        errorCode: safeFailure.code,
        errorMessage: safeFailure.message,
        processedAt: null,
        expectedStatus: 'PROCESSING',
      });
    } catch {
      // The safe failure is still returned to the caller if persistence is unavailable.
    }
  }
}

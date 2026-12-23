import { randomUUID } from 'node:crypto';

import type { DocumentRecord, DocumentStatus } from '../../src/domain/document.js';
import {
  DocumentStatusConflictError,
  DuplicateDocumentChecksumError,
} from '../../src/domain/errors.js';
import type {
  CreateDocumentInput,
  DocumentRepository,
  EmbeddingSearchInput,
  EmbeddingSearchMatch,
  EmbeddingSpaceSummary,
  EmbeddingStore,
  ListDocumentsInput,
  NewChunkEmbedding,
  UpdateDocumentInput,
} from '../../src/application/ports/index.js';

function clone<T>(value: T): T {
  return structuredClone(value);
}

export class InMemoryDocumentRepository implements DocumentRepository {
  private readonly documents = new Map<string, DocumentRecord>();

  async create(input: CreateDocumentInput): Promise<DocumentRecord> {
    for (const document of this.documents.values()) {
      if (document.checksum === input.checksum) {
        throw new DuplicateDocumentChecksumError();
      }
    }

    const now = new Date();
    const document: DocumentRecord = {
      id: randomUUID(),
      filename: input.filename,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      checksum: input.checksum,
      status: 'PENDING',
      rawText: input.rawText,
      chunkCount: 0,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
      processedAt: null,
    };
    this.documents.set(document.id, document);
    return clone(document);
  }

  async findById(id: string): Promise<DocumentRecord | null> {
    const document = this.documents.get(id);
    return document ? clone(document) : null;
  }

  async findByChecksum(checksum: string): Promise<DocumentRecord | null> {
    for (const document of this.documents.values()) {
      if (document.checksum === checksum) {
        return clone(document);
      }
    }
    return null;
  }

  async list(input: ListDocumentsInput): Promise<DocumentRecord[]> {
    return Array.from(this.documents.values())
      .filter((document) => !input.status || document.status === input.status)
      .slice(input.offset ?? 0, (input.offset ?? 0) + (input.limit ?? 50))
      .map(clone);
  }

  async update(id: string, input: UpdateDocumentInput): Promise<DocumentRecord> {
    const document = this.documents.get(id);
    if (!document) {
      throw new Error(`Document ${id} was not found`);
    }

    const { expectedStatus, ...changes } = input;
    if (expectedStatus !== undefined && document.status !== expectedStatus) {
      throw new DocumentStatusConflictError();
    }

    Object.assign(document, changes, { updatedAt: new Date() });
    return clone(document);
  }

  async delete(id: string): Promise<boolean> {
    return this.documents.delete(id);
  }
}

interface StoredEmbeddings {
  model: string;
  dimensions: number;
  chunks: NewChunkEmbedding[];
}

function cosineSimilarity(left: readonly number[], right: readonly number[]): number {
  if (left.length !== right.length) {
    return 0;
  }
  return left.reduce((sum, value, index) => sum + value * (right[index] ?? 0), 0);
}

export class InMemoryEmbeddingStore implements EmbeddingStore {
  private readonly chunksByDocument = new Map<string, StoredEmbeddings>();

  constructor(private readonly documents: DocumentRepository) {}

  failNextReplace = false;
  failNextSearch = false;

  async replaceDocumentEmbeddings(
    documentId: string,
    model: string,
    dimensions: number,
    chunks: NewChunkEmbedding[],
  ): Promise<void> {
    if (this.failNextReplace) {
      this.failNextReplace = false;
      throw new Error('Simulated persistence failure');
    }
    if (!(await this.documents.findById(documentId))) {
      throw new Error(`Document ${documentId} does not exist`);
    }
    for (const chunk of chunks) {
      if (chunk.vector.length !== dimensions) {
        throw new Error(`Expected ${dimensions}-dimensional vector`);
      }
    }
    this.chunksByDocument.set(documentId, clone({ model, dimensions, chunks }));
  }

  getChunks(documentId: string): NewChunkEmbedding[] {
    return clone(this.chunksByDocument.get(documentId)?.chunks ?? []);
  }

  async search(input: EmbeddingSearchInput): Promise<EmbeddingSearchMatch[]> {
    if (this.failNextSearch) {
      this.failNextSearch = false;
      throw new Error('Simulated search failure');
    }

    const matches: EmbeddingSearchMatch[] = [];
    for (const [documentId, stored] of this.chunksByDocument) {
      const document = await this.documents.findById(documentId);
      if (
        !document ||
        document.status !== 'READY' ||
        stored.model !== input.model ||
        stored.dimensions !== input.dimensions ||
        (input.documentIds && !input.documentIds.includes(documentId))
      ) {
        continue;
      }

      for (const chunk of stored.chunks) {
        const similarity = cosineSimilarity(input.vector, chunk.vector);
        if (Number.isFinite(similarity) && similarity >= input.minSimilarity) {
          matches.push({
            chunkId: `${documentId}:${chunk.ordinal}`,
            documentId,
            ordinal: chunk.ordinal,
            content: chunk.content,
            metadata: clone(chunk.metadata),
            filename: document.filename,
            similarity,
          });
        }
      }
    }

    return matches
      .sort((left, right) => right.similarity - left.similarity)
      .slice(0, input.topK);
  }

  async getEmbeddingSpaces(): Promise<EmbeddingSpaceSummary[]> {
    const spaces = new Map<string, EmbeddingSpaceSummary>();

    for (const [documentId, stored] of this.chunksByDocument) {
      const document = await this.documents.findById(documentId);
      if (!document || document.status !== 'READY' || stored.chunks.length === 0) {
        continue;
      }

      const key = `${stored.model}\u0000${stored.dimensions}`;
      const summary = spaces.get(key) ?? {
        model: stored.model,
        dimensions: stored.dimensions,
        chunkCount: 0,
      };
      summary.chunkCount += stored.chunks.length;
      spaces.set(key, summary);
    }

    return [...spaces.values()];
  }
}

export function statusOf(document: DocumentRecord): DocumentStatus {
  return document.status;
}

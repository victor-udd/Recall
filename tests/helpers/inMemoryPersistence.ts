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

export class InMemoryEmbeddingStore implements EmbeddingStore {
  private readonly chunksByDocument = new Map<string, NewChunkEmbedding[]>();

  constructor(private readonly documents: DocumentRepository) {}

  failNextReplace = false;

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
    this.chunksByDocument.set(documentId, clone(chunks));
  }

  getChunks(documentId: string): NewChunkEmbedding[] {
    return clone(this.chunksByDocument.get(documentId) ?? []);
  }

  async search(_input: EmbeddingSearchInput): Promise<EmbeddingSearchMatch[]> {
    throw new Error('Search is not implemented by the in-memory test store');
  }
}

export function statusOf(document: DocumentRecord): DocumentStatus {
  return document.status;
}

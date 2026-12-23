import type { DocumentRecord, DocumentStatus } from '../../domain/document.js';

export interface CreateDocumentInput {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
  rawText: string;
}

export interface UpdateDocumentInput {
  status?: DocumentStatus;
  chunkCount?: number;
  errorCode?: string | null;
  errorMessage?: string | null;
  processedAt?: Date | null;
  expectedStatus?: DocumentStatus;
}

export interface ListDocumentsInput {
  limit?: number;
  offset?: number;
  status?: DocumentStatus;
}

export interface DocumentRepository {
  create(input: CreateDocumentInput): Promise<DocumentRecord>;
  findById(id: string): Promise<DocumentRecord | null>;
  findByChecksum(checksum: string): Promise<DocumentRecord | null>;
  list(input: ListDocumentsInput): Promise<DocumentRecord[]>;
  update(id: string, input: UpdateDocumentInput): Promise<DocumentRecord>;
  delete(id: string): Promise<boolean>;
}

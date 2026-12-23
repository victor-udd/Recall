import type { DocumentRecord } from '../../domain/document.js';
import {
  normalizeDocument,
  validateDocumentType,
  type AllowedDocumentMimeType,
} from '../../domain/documentContent.js';
import {
  DocumentProcessingFailure,
  DuplicateDocumentChecksumError,
  type DocumentErrorCode,
} from '../../domain/errors.js';
import type { DocumentRepository } from '../ports/index.js';

export interface UploadDocumentInput {
  filename: string;
  mimeType: string;
  buffer: Buffer;
}

export interface UploadDocumentResult {
  document: DocumentRecord;
  duplicate: boolean;
  processingError?: {
    code: DocumentErrorCode;
    message: string;
  };
}

export interface DocumentProcessor {
  execute(
    documentId: string,
    options?: { allowedStatuses?: readonly DocumentRecord['status'][] },
  ): Promise<DocumentRecord>;
}

function isDuplicateChecksumError(error: unknown): boolean {
  return (
    error instanceof DuplicateDocumentChecksumError ||
    (error instanceof Error && 'code' in error && error.code === 'P2002')
  );
}

export class UploadDocument {
  constructor(
    private readonly documents: DocumentRepository,
    private readonly processor: DocumentProcessor,
    private readonly maxBytes = 2_097_152,
  ) {}

  async execute(input: UploadDocumentInput): Promise<UploadDocumentResult> {
    const mimeType: AllowedDocumentMimeType = validateDocumentType(
      input.filename,
      input.mimeType,
    );
    const normalized = normalizeDocument(input.buffer, this.maxBytes);
    const existing = await this.documents.findByChecksum(normalized.checksum);
    if (existing) {
      return { document: existing, duplicate: true };
    }

    let created;
    try {
      created = await this.documents.create({
        filename: input.filename,
        mimeType,
        sizeBytes: normalized.bytes,
        checksum: normalized.checksum,
        rawText: normalized.text,
      });
    } catch (error) {
      if (isDuplicateChecksumError(error)) {
        const winner = await this.documents.findByChecksum(normalized.checksum);
        if (winner) {
          return { document: winner, duplicate: true };
        }
      }
      throw error;
    }

    try {
      const processed = await this.processor.execute(created.id, {
        allowedStatuses: ['PENDING'],
      });
      return { document: processed, duplicate: false };
    } catch (error) {
      if (!(error instanceof DocumentProcessingFailure)) {
        throw error;
      }

      const failed =
        (await this.documents.findById(created.id)) ??
        ({
          ...created,
          status: 'FAILED' as const,
          chunkCount: 0,
          errorCode: error.code,
          errorMessage: error.message,
          processedAt: null,
        });

      return {
        document: failed,
        duplicate: false,
        processingError: { code: error.code, message: error.message },
      };
    }
  }
}

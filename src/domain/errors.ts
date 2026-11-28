export type DocumentErrorCode =
  | 'DUPLICATE_CHECKSUM'
  | 'DOCUMENT_NOT_FOUND'
  | 'INVALID_DOCUMENT_STATUS'
  | 'INVALID_DOCUMENT'
  | 'EMBEDDING_PROVIDER_FAILED'
  | 'EMBEDDING_TIMEOUT'
  | 'INVALID_EMBEDDING_DIMENSIONS'
  | 'PERSISTENCE_FAILED'
  | 'PROCESSING_FAILED';

export class RecallDomainError extends Error {
  constructor(
    readonly code: DocumentErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RecallDomainError';
  }
}

export class DuplicateDocumentChecksumError extends RecallDomainError {
  constructor() {
    super('DUPLICATE_CHECKSUM', 'A document with this checksum already exists');
    this.name = 'DuplicateDocumentChecksumError';
  }
}

export class DocumentNotFoundError extends RecallDomainError {
  constructor(id: string) {
    super('DOCUMENT_NOT_FOUND', `Document ${id} was not found`);
    this.name = 'DocumentNotFoundError';
  }
}

export class InvalidDocumentStatusError extends RecallDomainError {
  constructor(
    readonly actualStatus: string,
    readonly expectedStatuses: readonly string[],
  ) {
    super(
      'INVALID_DOCUMENT_STATUS',
      `Document status ${actualStatus} is not one of ${expectedStatuses.join(', ')}`,
    );
    this.name = 'InvalidDocumentStatusError';
  }
}

export class DocumentStatusConflictError extends RecallDomainError {
  constructor() {
    super('INVALID_DOCUMENT_STATUS', 'Document status changed before the update completed');
    this.name = 'DocumentStatusConflictError';
  }
}

export class DocumentProcessingFailure extends RecallDomainError {
  constructor(code: DocumentErrorCode, message: string) {
    super(code, message);
    this.name = 'DocumentProcessingFailure';
  }
}

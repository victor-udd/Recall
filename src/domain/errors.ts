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

export type RetrievalErrorCode =
  | 'INVALID_QUESTION'
  | 'QUESTION_TOO_LONG'
  | 'INVALID_TOP_K'
  | 'RETRIEVAL_PROVIDER_FAILED'
  | 'RETRIEVAL_TIMEOUT'
  | 'INVALID_EMBEDDING_DIMENSIONS'
  | 'EMBEDDING_SPACE_MISMATCH'
  | 'RETRIEVAL_FAILED';

export type AnswerErrorCode =
  | 'ANSWER_GENERATION_FAILED'
  | 'INVALID_GENERATED_ANSWER'
  | 'ANSWER_TIMEOUT'
  | 'ANSWER_RETRIEVAL_UNAVAILABLE';

export type RecallErrorCode = DocumentErrorCode | RetrievalErrorCode | AnswerErrorCode;

export class RecallDomainError extends Error {
  constructor(
    readonly code: RecallErrorCode,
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
  declare readonly code: DocumentErrorCode;

  constructor(code: DocumentErrorCode, message: string) {
    super(code, message);
    this.name = 'DocumentProcessingFailure';
  }
}

export class RetrievalError extends RecallDomainError {
  declare readonly code: RetrievalErrorCode;

  constructor(
    code: RetrievalErrorCode,
    message: string,
    readonly causeCode?: string,
  ) {
    super(code, message);
    this.name = 'RetrievalError';
  }
}

export class AnswerGenerationError extends RecallDomainError {
  declare readonly code: AnswerErrorCode;

  constructor(code: AnswerErrorCode, message: string) {
    super(code, message);
    this.name = 'AnswerGenerationError';
  }
}

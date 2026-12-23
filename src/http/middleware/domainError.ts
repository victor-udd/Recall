import type { NextFunction, Request, Response } from 'express';

import {
  DocumentContentError,
  type DocumentContentErrorCode,
} from '../../domain/documentContent.js';
import {
  AnswerGenerationError,
  DocumentNotFoundError,
  DocumentProcessingFailure,
  DocumentStatusConflictError,
  DuplicateDocumentChecksumError,
  InvalidDocumentStatusError,
  RetrievalError,
  type RetrievalErrorCode,
} from '../../domain/errors.js';
import { HttpError } from './error.js';

const RETRIEVAL_CLIENT_ERRORS: readonly RetrievalErrorCode[] = [
  'INVALID_QUESTION',
  'QUESTION_TOO_LONG',
  'INVALID_TOP_K',
];

const RETRIEVAL_UNAVAILABLE_ERRORS: readonly RetrievalErrorCode[] = [
  'RETRIEVAL_FAILED',
  'EMBEDDING_SPACE_MISMATCH',
];

export function domainErrorMiddleware(
  error: unknown,
  _req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (error instanceof DocumentContentError) {
    const statusCode = error.code === ('DOCUMENT_TOO_LARGE' satisfies DocumentContentErrorCode) ? 413 : 400;
    next(new HttpError(statusCode, error.code, error.message));
    return;
  }

  if (error instanceof DocumentNotFoundError) {
    next(new HttpError(404, 'DOCUMENT_NOT_FOUND', 'Document not found'));
    return;
  }

  if (
    error instanceof InvalidDocumentStatusError ||
    error instanceof DocumentStatusConflictError
  ) {
    next(
      new HttpError(
        409,
        'INVALID_DOCUMENT_STATUS',
        'Document cannot be processed in its current status',
      ),
    );
    return;
  }

  if (error instanceof DuplicateDocumentChecksumError) {
    next(new HttpError(409, error.code, error.message));
    return;
  }

  if (error instanceof DocumentProcessingFailure) {
    next(new HttpError(422, error.code, error.message));
    return;
  }

  if (error instanceof RetrievalError) {
    if (RETRIEVAL_CLIENT_ERRORS.includes(error.code)) {
      next(new HttpError(400, error.code, error.message));
    } else if (RETRIEVAL_UNAVAILABLE_ERRORS.includes(error.code)) {
      next(new HttpError(503, 'RETRIEVAL_UNAVAILABLE', 'Retrieval is temporarily unavailable'));
    } else {
      next(new HttpError(422, error.code, error.message));
    }
    return;
  }

  if (error instanceof AnswerGenerationError) {
    const statusCode = error.code === 'ANSWER_RETRIEVAL_UNAVAILABLE' ? 503 : 422;
    next(new HttpError(statusCode, error.code, error.message));
    return;
  }

  next(error);
}

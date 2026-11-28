import type { NextFunction, Request, Response } from 'express';

import type { AppLogger } from '../../logger.js';
import { getRequestId } from './requestId.js';

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

function hasType(error: unknown, type: string): boolean {
  return (
    error instanceof Error &&
    'type' in error &&
    (error as Error & { type?: unknown }).type === type
  );
}

function toErrorResponse(
  error: unknown,
  requestId: string,
): { statusCode: number; body: Record<string, unknown> } {
  if (error instanceof HttpError) {
    return {
      statusCode: error.statusCode,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
          requestId,
        },
      },
    };
  }

  if (hasType(error, 'entity.parse.failed')) {
    return {
      statusCode: 400,
      body: {
        error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON', requestId },
      },
    };
  }

  if (hasType(error, 'entity.too.large')) {
    return {
      statusCode: 413,
      body: {
        error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large', requestId },
      },
    };
  }

  return {
    statusCode: 500,
    body: {
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error', requestId },
    },
  };
}

export function notFoundMiddleware(_req: Request, _res: Response, next: NextFunction): void {
  next(new HttpError(404, 'NOT_FOUND', 'Route not found'));
}

export function errorMiddleware(logger: AppLogger) {
  return (error: unknown, req: Request, res: Response, next: NextFunction): void => {
    if (res.headersSent) {
      next(error);
      return;
    }

    const requestId = getRequestId(res);
    const { statusCode, body } = toErrorResponse(error, requestId);

    if (statusCode >= 500) {
      logger.error(
        {
          err: error,
          requestId,
          method: req.method,
          path: req.path,
        },
        'request failed',
      );
    } else {
      logger.warn(
        { requestId, method: req.method, path: req.path, code: body.error },
        'request rejected',
      );
    }

    res.status(statusCode).json(body);
  };
}

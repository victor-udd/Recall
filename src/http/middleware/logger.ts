import type { NextFunction, Request, Response } from 'express';

import type { AppLogger } from '../../logger.js';
import { getRequestId } from './requestId.js';

export function requestLoggerMiddleware(logger: AppLogger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const startedAt = Date.now();

    res.once('finish', () => {
      logger.info(
        {
          requestId: getRequestId(res),
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - startedAt,
        },
        'request completed',
      );
    });

    next();
  };
}

import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';

import { HttpError } from './error.js';

const ALLOWED_MIME_TYPES = new Set(['text/plain', 'text/markdown']);

export function singleDocumentUpload(maxBytes: number) {
  const parser = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxBytes,
      files: 1,
      fields: 0,
      parts: 2,
    },
    fileFilter(_req, file, callback) {
      const mimeType = file.mimetype.split(';', 1)[0]?.trim().toLowerCase() ?? '';
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        callback(new HttpError(415, 'UNSUPPORTED_MIME_TYPE', 'Unsupported file type'));
        return;
      }
      callback(null, true);
    },
  }).single('file');

  return (req: Request, res: Response, next: NextFunction): void => {
    parser(req, res, (error: unknown) => {
      if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
          next(
            new HttpError(
              413,
              'PAYLOAD_TOO_LARGE',
              `Document exceeds the ${maxBytes}-byte upload limit`,
            ),
          );
          return;
        }
        next(new HttpError(400, 'INVALID_UPLOAD', 'Invalid multipart document upload'));
        return;
      }
      next(error);
    });
  };
}

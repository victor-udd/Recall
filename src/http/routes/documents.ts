import { Router } from 'express';
import { z } from 'zod';

import type { DocumentRecord } from '../../domain/document.js';
import type { UploadDocumentResult } from '../../application/useCases/index.js';
import { HttpError } from '../middleware/error.js';
import { singleDocumentUpload } from '../middleware/upload.js';

const documentIdSchema = z.object({ id: z.uuid() });

export interface DocumentsRouterDeps {
  maxUploadBytes: number;
  upload: {
    execute(input: {
      filename: string;
      mimeType: string;
      buffer: Buffer;
    }): Promise<UploadDocumentResult>;
  };
  process: {
    execute(
      documentId: string,
      options?: { allowedStatuses?: readonly DocumentRecord['status'][] },
    ): Promise<DocumentRecord>;
  };
}

function toDocumentResponse(result: UploadDocumentResult) {
  const { document } = result;
  return {
    id: document.id,
    filename: document.filename,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    checksum: document.checksum,
    status: document.status,
    chunkCount: document.chunkCount,
    errorCode: document.errorCode,
    errorMessage: document.errorMessage,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    processedAt: document.processedAt,
    duplicate: result.duplicate,
    ...(result.processingError ? { processingError: result.processingError } : {}),
  };
}

export function documentsRouter(deps: DocumentsRouterDeps): Router {
  const router = Router();

  router.post('/documents', singleDocumentUpload(deps.maxUploadBytes), async (req, res) => {
    const file = req.file;
    if (!file) {
      throw new HttpError(400, 'MISSING_FILE', 'A file is required in the "file" field');
    }

    const result = await deps.upload.execute({
      filename: file.originalname,
      mimeType: file.mimetype,
      buffer: file.buffer,
    });

    res.status(201).json(toDocumentResponse(result));
  });

  router.post('/documents/:id/retry', async (req, res) => {
    const parsed = documentIdSchema.safeParse(req.params);
    if (!parsed.success) {
      throw new HttpError(400, 'INVALID_DOCUMENT_ID', 'Document ID must be a UUID');
    }

    const document = await deps.process.execute(parsed.data.id, {
      allowedStatuses: ['FAILED'],
    });
    res.status(200).json(toDocumentResponse({ document, duplicate: false }));
  });

  return router;
}

import { Router } from 'express';
import { z } from 'zod';

import { MAX_QUESTION_LENGTH, MAX_TOP_K, type RetrievalResult } from '../../domain/retrieval.js';
import { HttpError } from '../middleware/error.js';

const retrieveBodySchema = z
  .object({
    question: z
      .string()
      .min(1)
      .max(MAX_QUESTION_LENGTH)
      .refine((value) => value.trim().length > 0, { message: 'Question must not be empty' }),
    topK: z.number().int().min(1).max(MAX_TOP_K).optional(),
  })
  .strict();

export interface RetrieveRouterDeps {
  retrieve: {
    execute(input: { question: string; topK?: number }): Promise<RetrievalResult>;
  };
}

export function retrieveRouter(deps: RetrieveRouterDeps): Router {
  const router = Router();

  router.post('/retrieve', async (req, res) => {
    const parsed = retrieveBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(
        400,
        'INVALID_RETRIEVAL_REQUEST',
        'A non-empty question of at most 2000 characters is required; topK must be 1-10',
        parsed.error.flatten(),
      );
    }

    const result = await deps.retrieve.execute(parsed.data);
    res.status(200).json(result);
  });

  return router;
}

import { readFileSync } from 'node:fs';

import { config as loadEnv } from 'dotenv';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { ApproximateChunker } from '../src/application/services/chunker.js';
import { parseEnv } from '../src/config/env.js';
import { createLogger } from '../src/logger.js';
import { createPrismaClient } from '../src/infrastructure/db/prisma.js';
import { createProviders } from '../src/infrastructure/providers/index.js';
import { PrismaDocumentRepository } from '../src/infrastructure/repositories/prismaDocumentRepository.js';
import { PrismaEmbeddingStore } from '../src/infrastructure/repositories/prismaEmbeddingStore.js';
import {
  round,
  runSignature,
  scoreExample,
  summarizeScores,
  type ExampleScore,
  type RetrievalDataset,
  type RunSignatureRow,
} from './retrievalEvaluation.js';

loadEnv();

const dataset = JSON.parse(
  readFileSync(new URL('../evals/retrieval-v1.json', import.meta.url), 'utf8'),
) as RetrievalDataset;

const env = parseEnv();
const logger = createLogger({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
const providers = createProviders(env);
const prisma = createPrismaClient(env);
const documentRepository = new PrismaDocumentRepository(prisma);
const embeddingStore = new PrismaEmbeddingStore(prisma);
const prefix = 'eval-retrieval-v1-';

interface EvaluationRow extends Partial<ExampleScore> {
  id: string;
  question: string;
  expectedSources: number;
  retrieved: number;
  sufficientContext: boolean;
  sufficientContextCorrect: boolean;
}

interface PipelineRun {
  rows: EvaluationRow[];
  signatures: RunSignatureRow[];
}

async function cleanDocuments(): Promise<void> {
  await prisma.document.deleteMany({ where: { filename: { startsWith: prefix } } });
}

async function runPipeline(): Promise<PipelineRun> {
  await cleanDocuments();

  const app = createApp({
    config: {
      ...env,
      TOP_K: dataset.config.topK,
      MIN_SIMILARITY: dataset.config.minSimilarity,
    },
    logger,
    ...providers,
    documentRepository,
    embeddingStore,
    chunker: new ApproximateChunker({
      targetTokens: dataset.config.chunkSizeTokens,
      overlapTokens: dataset.config.overlapTokens,
    }),
  });

  const datasetIds = new Map<string, string>();
  for (const document of dataset.documents) {
    const response = await request(app)
      .post('/documents')
      .attach('file', Buffer.from(document.content, 'utf8'), {
        filename: `${prefix}${document.id}.md`,
        contentType: 'text/markdown',
      });
    if (response.status !== 201 || response.body.status !== 'READY') {
      throw new Error(`Failed to ingest evaluation document ${document.id}`);
    }
    datasetIds.set(response.body.id, document.id);
  }

  const rows: EvaluationRow[] = [];
  const signatures: RunSignatureRow[] = [];

  for (const example of dataset.examples) {
    const response = await request(app)
      .post('/retrieve')
      .send({ question: example.question, topK: dataset.config.topK });
    if (response.status !== 200) {
      throw new Error(`Retrieval failed for ${example.id}: ${response.body.error?.code}`);
    }

    const ranked = response.body.results.map((result: {
      documentId: string;
      content: string;
      similarity: number;
    }) => ({
      documentId: datasetIds.get(result.documentId) ?? result.documentId,
      content: result.content,
      similarity: result.similarity,
    }));

    const score = scoreExample(ranked, example.relevantSources);
    const sufficientContextCorrect =
      example.relevantSources.length === 0
        ? response.body.sufficientContext === false
        : response.body.sufficientContext === true && score.recallAtK > 0;

    rows.push({
      id: example.id,
      question: example.question,
      expectedSources: example.relevantSources.length,
      retrieved: ranked.length,
      sufficientContext: response.body.sufficientContext,
      sufficientContextCorrect,
      ...(example.relevantSources.length === 0 ? {} : score),
    });
    signatures.push({
      id: example.id,
      ranked: response.body.results.map((result: {
        documentId: string;
        ordinal: number;
        similarity: number;
      }) => ({
        documentId: datasetIds.get(result.documentId) ?? result.documentId,
        ordinal: result.ordinal,
        similarity: result.similarity,
      })),
    });
  }

  return { rows, signatures };
}

function answerableRows(rows: EvaluationRow[]): EvaluationRow[] {
  return rows.filter((row) => row.expectedSources > 0);
}

function negativeRows(rows: EvaluationRow[]): EvaluationRow[] {
  return rows.filter((row) => row.expectedSources === 0);
}

function mean(values: number[]): number {
  return values.length === 0 ? 0 : round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

async function main(): Promise<void> {
  try {
    const first = await runPipeline();
    const second = await runPipeline();
    const answerable = answerableRows(first.rows);
    const negatives = negativeRows(first.rows);
    const recallPrecisionMrr = summarizeScores(
      answerable.map((row) => ({
        recallAtK: row.recallAtK ?? 0,
        precisionAtK: row.precisionAtK ?? 0,
        reciprocalRank: row.reciprocalRank ?? 0,
        relevantChunksFound: row.relevantChunksFound ?? 0,
        firstRelevantRank: row.firstRelevantRank ?? null,
      })),
    );
    const repeatable = runSignature(first.signatures) === runSignature(second.signatures);

    console.log(
      JSON.stringify(
        {
          datasetVersion: dataset.version,
          config: dataset.config,
          corpusSize: dataset.documents.length,
          answerableExamples: answerable.length,
          unanswerableExamples: negatives.length,
          metrics: {
            ...recallPrecisionMrr,
            sufficientContextAccuracy: round(
              mean(first.rows.map((row) => (row.sufficientContextCorrect ? 1 : 0))),
            ),
            falsePositiveRate: round(
              mean(negatives.map((row) => (row.retrieved > 0 ? 1 : 0))),
            ),
          },
          repeatable,
          perExample: first.rows.map((row) => ({
            id: row.id,
            retrieved: row.retrieved,
            sufficientContext: row.sufficientContext,
            sufficientContextCorrect: row.sufficientContextCorrect,
            firstRelevantRank: row.firstRelevantRank ?? null,
            recallAtK: row.recallAtK === undefined ? undefined : round(row.recallAtK),
            precisionAtK: row.precisionAtK === undefined ? undefined : round(row.precisionAtK),
            reciprocalRank: row.reciprocalRank === undefined ? undefined : round(row.reciprocalRank),
          })),
        },
        null,
        2,
      ),
    );

    if (!repeatable) {
      process.exitCode = 1;
    }
  } finally {
    await cleanDocuments();
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

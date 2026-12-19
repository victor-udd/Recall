import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { createPrismaClient } from '../src/infrastructure/db/prisma.js';

import { parseEnv } from '../src/config/env.js';
import { createProviders } from '../src/infrastructure/providers/index.js';
import { PrismaDocumentRepository } from '../src/infrastructure/repositories/prismaDocumentRepository.js';
import { PrismaEmbeddingStore } from '../src/infrastructure/repositories/prismaEmbeddingStore.js';
import { ApproximateChunker } from '../src/application/services/chunker.js';
import { UploadDocument } from '../src/application/useCases/uploadDocument.js';
import { ProcessDocument } from '../src/application/useCases/processDocument.js';
import { EmbedQuestion } from '../src/application/useCases/embedQuestion.js';
import { RetrieveDocuments } from '../src/application/useCases/retrieveDocuments.js';
import { GenerateAnswer } from '../src/application/useCases/generateAnswer.js';

type EvalQuestion = {
  id: string;
  question: string;
  answerable: boolean;
  expectedSources: Array<{ filename: string; ordinal: number }>;
};

type AskResponse = {
  question: string;
  sufficientContext: boolean;
  answer: string | null;
  citations: Array<{ chunkId: string; documentId: string; filename: string; ordinal: number }>;
};

function loadDotEnv(): void {
  const envPath = path.resolve('.env');
  try {
    // Node 20+ supports process.loadEnvFile; keep silent.
    (process as NodeJS.Process & { loadEnvFile?: (p?: string) => void }).loadEnvFile?.(envPath);
  } catch {
    // ignore missing .env
  }
}

function assertLiveMode() {
  const mode = process.env.PROVIDER_MODE;
  if (mode !== 'gemini') {
    throw new Error('Refusing to run: PROVIDER_MODE must be gemini for live eval (set in env/.env).');
  }
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Refusing to run: GEMINI_API_KEY is required for live eval.');
  }
}

function quoteIdent(name: string): string {
  return '"' + name.replaceAll('"', '""') + '"';
}

async function recreateDatabase(adminUrl: string, dbName: string): Promise<void> {
  const admin = createPrismaClient(parseEnv({ ...process.env, DATABASE_URL: adminUrl, PROVIDER_MODE: 'fake' }));
  try {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${quoteIdent(dbName)}`);
    await admin.$executeRawUnsafe(`CREATE DATABASE ${quoteIdent(dbName)}`);
  } finally {
    await admin.$disconnect();
  }
}

async function runMigrations(databaseUrl: string): Promise<void> {
  const { execSync } = await import('node:child_process');
  execSync('npx prisma migrate deploy', {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'inherit',
  });
}

function withDbName(databaseUrl: string, dbName: string): { adminUrl: string; evalUrl: string } {
  const url = new URL(databaseUrl);
  const admin = new URL(databaseUrl);
  admin.pathname = '/postgres';
  url.pathname = `/${dbName}`;
  return { adminUrl: admin.toString(), evalUrl: url.toString() };
}

async function main() {
  loadDotEnv();
  assertLiveMode();

  const baseEnv = parseEnv(process.env);
  const { adminUrl, evalUrl } = withDbName(baseEnv.DATABASE_URL, 'recall_eval_live');
  await recreateDatabase(adminUrl, 'recall_eval_live');
  await runMigrations(evalUrl);

  const env = parseEnv({ ...process.env, DATABASE_URL: evalUrl, PROVIDER_MODE: 'gemini' });
  const providers = createProviders(env);
  const prisma = createPrismaClient(parseEnv({ ...process.env, DATABASE_URL: evalUrl, PROVIDER_MODE: 'gemini' }));
  const documentRepository = new PrismaDocumentRepository(prisma);
  const embeddingStore = new PrismaEmbeddingStore(prisma);
  const chunker = new ApproximateChunker({
    targetTokens: env.CHUNK_SIZE_TOKENS,
    overlapTokens: env.CHUNK_OVERLAP_TOKENS,
  });
  const processDocument = new ProcessDocument(
    documentRepository,
    embeddingStore,
    {
      chunker,
      embeddingProvider: providers.embeddingProvider,
      batchSize: env.EMBEDDING_BATCH_SIZE,
      timeoutMs: env.PROVIDER_TIMEOUT_MS,
      expectedDimensions: env.EMBEDDING_DIMENSIONS,
    },
  );
  const upload = new UploadDocument(documentRepository, processDocument, env.MAX_UPLOAD_BYTES);
  const embedQuestion = new EmbedQuestion(providers.embeddingProvider, {
    topK: env.TOP_K,
    minSimilarity: env.MIN_SIMILARITY,
    expectedDimensions: env.EMBEDDING_DIMENSIONS,
    timeoutMs: env.PROVIDER_TIMEOUT_MS,
  });
  const retrieveDocuments = new RetrieveDocuments(embeddingStore, embedQuestion, {
    topK: env.TOP_K,
    minSimilarity: env.MIN_SIMILARITY,
    expectedDimensions: env.EMBEDDING_DIMENSIONS,
    timeoutMs: env.PROVIDER_TIMEOUT_MS,
  });
  const generateAnswer = new GenerateAnswer(retrieveDocuments, providers.languageModelProvider, {
    maxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
    maxRetries: env.PROVIDER_MAX_RETRIES,
    retryBaseDelayMs: env.RETRY_BASE_DELAY_MS,
    timeoutMs: env.PROVIDER_TIMEOUT_MS,
  });

  const docsDir = path.resolve('eval/docs');
  const files = ['README.md', 'recall-operational-notes.txt'];
  const ingested: Array<{ filename: string; documentId: string; status: string; chunkCount: number }> = [];

  try {
    for (const filename of files) {
      const full = path.join(docsDir, filename);
      const buffer = readFileSync(full);
      const mimeType = filename.endsWith('.md') ? 'text/markdown' : 'text/plain';
      const uploaded = await upload.execute({ filename, mimeType, size: buffer.byteLength, buffer } as any);
      const doc = (uploaded as any).document ?? (uploaded as any);
      ingested.push({ filename, documentId: doc.id, status: doc.status, chunkCount: doc.chunkCount });
    }

    const chunks = await prisma.chunk.findMany({
      include: { document: { select: { filename: true } } },
      orderBy: [{ document: { filename: 'asc' } }, { ordinal: 'asc' }],
    });
    const chunkBySource = new Map<string, { id: string; documentId: string; filename: string; ordinal: number }>();
    for (const c of chunks) {
      chunkBySource.set(`${c.document.filename}#${c.ordinal}`, {
        id: c.id,
        documentId: c.documentId,
        filename: c.document.filename,
        ordinal: c.ordinal,
      });
    }

    const questions = JSON.parse(readFileSync(path.resolve('eval/questions.json'), 'utf8')) as EvalQuestion[];
    const rows: Array<Record<string, unknown>> = [];
    let answerableTotal = 0;
    let retrievalHits = 0;
    let totalCitations = 0;
    let validCitations = 0;
    let unanswerableTotal = 0;
    let correctRefusals = 0;
    let totalLatencyMs = 0;

    for (const q of questions) {
      const started = performance.now();
      const result = await generateAnswer.execute({ question: q.question, topK: env.TOP_K });
      const latencyMs = Math.round(performance.now() - started);
      totalLatencyMs += latencyMs;

      // Re-run retrieval for hit-rate against actual retrieval set.
      const retrieval = await retrieveDocuments.execute({ question: q.question, topK: env.TOP_K });

      const expectedChunkIds = q.expectedSources
        .map((s) => chunkBySource.get(`${s.filename}#${s.ordinal}`)?.id)
        .filter((v): v is string => typeof v === 'string');
      const retrievedIds = new Set(retrieval.results.map((r) => r.chunkId));
      const retrievalHit = q.answerable ? expectedChunkIds.some((id) => retrievedIds.has(id)) : null;

      if (q.answerable) {
        answerableTotal += 1;
        if (retrievalHit) retrievalHits += 1;
      } else {
        unanswerableTotal += 1;
        if (result.sufficientContext === false && result.answer === null && result.citations.length === 0) {
          correctRefusals += 1;
        }
      }

      const citations = result.citations as AskResponse['citations'];
      let citationValidCount = 0;
      for (const c of citations) {
        totalCitations += 1;
        const match = retrieval.results.find((r) => r.chunkId === c.chunkId);
        const ok = Boolean(
          match &&
            c.documentId === match.documentId &&
            c.filename === match.filename &&
            c.ordinal === match.ordinal,
        );
        if (ok) {
          validCitations += 1;
          citationValidCount += 1;
        }
      }

      rows.push({
        id: q.id,
        answerable: q.answerable,
        question: q.question,
        latencyMs,
        sufficientContext: result.sufficientContext,
        answer: result.answer,
        citations,
        retrievalHit,
        citationCount: citations.length,
        validCitationCount: citationValidCount,
        retrieved: retrieval.results.map((r) => ({ chunkId: r.chunkId, filename: r.filename, ordinal: r.ordinal, similarity: r.similarity })),
      });
    }

    const summary = {
      totalQuestions: questions.length,
      answerableQuestions: answerableTotal,
      retrievalHits,
      retrievalHitRate: answerableTotal === 0 ? 0 : retrievalHits / answerableTotal,
      totalCitations,
      validCitations,
      validCitationRate: totalCitations === 0 ? 1 : validCitations / totalCitations,
      unanswerableQuestions: unanswerableTotal,
      correctRefusals,
      correctRefusalRate: unanswerableTotal === 0 ? 1 : correctRefusals / unanswerableTotal,
      averageLatencyMs: Math.round(totalLatencyMs / Math.max(questions.length, 1)),
      providerMode: env.PROVIDER_MODE,
      embeddingProvider: providers.embeddingProvider.constructor.name,
      embeddingModel: providers.embeddingProvider.model,
      languageModelProvider: providers.languageModelProvider.constructor.name,
      languageModel: providers.languageModelProvider.model,
    };

    const md = renderMarkdown(summary, ingested, rows);
    mkdirSync(path.resolve('eval'), { recursive: true });
    writeFileSync(path.resolve('eval/results.md'), md);
    writeFileSync(path.resolve('eval/results.json'), JSON.stringify({ summary, ingested, rows }, null, 2));

    console.log(JSON.stringify(summary, null, 2));
    console.log('Wrote eval/results.md and eval/results.json');
  } finally {
    await prisma.$disconnect().catch(() => undefined);
    // cleanup eval DB
    const admin = createPrismaClient(parseEnv({ ...process.env, DATABASE_URL: adminUrl, PROVIDER_MODE: 'fake' }));
    try {
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${quoteIdent('recall_eval_live')}`);
    } finally {
      await admin.$disconnect().catch(() => undefined);
    }
  }
}

function renderMarkdown(
  summary: Record<string, unknown>,
  ingested: Array<{ filename: string; documentId: string; status: string; chunkCount: number }>,
  rows: Array<Record<string, unknown>>,
): string {
  const lines: string[] = [];
  lines.push('# Live Evaluation Results');
  lines.push('');
  lines.push('This file was generated from a manual live-provider run. It is not CI evidence.');
  lines.push('');
  lines.push('## Setup');
  lines.push('');
  lines.push(`- Provider mode: \`${summary.providerMode}\``);
  lines.push(`- Embedding provider: \`${summary.embeddingProvider}\` (\`${summary.embeddingModel}\`)`);
  lines.push(`- Language model provider: \`${summary.languageModelProvider}\` (\`${summary.languageModel}\`)`);
  lines.push('- Documents ingested:');
  for (const d of ingested) {
    lines.push(`  - \`${d.filename}\` -> status=\`${d.status}\`, chunks=${d.chunkCount}`);
  }
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push(`- Retrieval hit rate (answerable): ${summary.retrievalHits}/${summary.answerableQuestions} = ${(Number(summary.retrievalHitRate) * 100).toFixed(1)}%`);
  lines.push(`- Valid citation rate: ${summary.validCitations}/${summary.totalCitations} = ${(Number(summary.validCitationRate) * 100).toFixed(1)}%`);
  lines.push(`- Correct refusals (unanswerable): ${summary.correctRefusals}/${summary.unanswerableQuestions} = ${(Number(summary.correctRefusalRate) * 100).toFixed(1)}%`);
  lines.push(`- Average latency: ${summary.averageLatencyMs} ms`);
  lines.push('');
  lines.push('## Per-question results');
  lines.push('');
  for (const row of rows) {
    lines.push(`### ${row.id} (${row.answerable ? 'answerable' : 'unanswerable'})`);
    lines.push('');
    lines.push(`- Question: ${row.question}`);
    lines.push(`- Latency: ${row.latencyMs} ms`);
    lines.push(`- sufficientContext: ${row.sufficientContext}`);
    lines.push(`- Retrieval hit: ${row.retrievalHit === null ? 'n/a' : row.retrievalHit}`);
    lines.push(`- Citations: ${row.citationCount} (valid ${row.validCitationCount})`);
    lines.push(`- Answer: ${row.answer === null ? 'null' : String(row.answer)}`);
    const cits = row.citations as Array<{ filename: string; ordinal: number; chunkId: string }>;
    if (cits.length > 0) {
      lines.push('- Citation sources:');
      for (const c of cits) lines.push(`  - ${c.filename}#${c.ordinal} (${c.chunkId})`);
    }
    lines.push('');
  }
  lines.push('## Notes');
  lines.push('');
  lines.push('- Retrieval hit means at least one expected source chunk for an answerable question appeared in the top-k retrieved results.');
  lines.push('- Valid citation means the citation chunkId existed in retrieved results and its document/filename/ordinal matched the retrieved chunk.');
  lines.push('- This is a small manual eval (10 questions, 2 documents). It is evidence, not a benchmark.');
  lines.push('');
  return lines.join('\n');
}

main().catch((error) => {
  const msg = error instanceof Error ? error.message : String(error);
  // Avoid printing env/keys; print only message.
  console.error(msg);
  process.exit(1);
});

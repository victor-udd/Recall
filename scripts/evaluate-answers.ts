import { readFileSync } from 'node:fs';

import request from 'supertest';

import { createApp } from '../src/app.js';
import {
  FakeLanguageModelProvider,
  type FakeLanguageModelMode,
} from '../src/infrastructure/providers/llm/fakeLanguageModelProvider.js';
import { createTestDeps } from '../tests/helpers/testDeps.js';

interface EvalDocument {
  filename: string;
  mimeType: string;
  content: string;
}

interface EvalExpectation {
  status: number;
  sufficientContext?: boolean;
  answer?: string | null;
  answerIncludes?: string;
  minCitations?: number;
  maxCitations?: number;
  citationFilename?: string;
  errorCode?: string;
}

interface EvalCase {
  id: string;
  question: string;
  documents: EvalDocument[];
  providerMode: FakeLanguageModelMode;
  live: boolean;
  expectation: EvalExpectation;
}

interface EvalDataset {
  version: string;
  config: {
    providerMode: 'fake';
    topK: number;
    maxRetries: number;
    timeoutMs: number;
  };
  cases: EvalCase[];
}

const dataset = JSON.parse(
  readFileSync(new URL('../evals/answers-v1.json', import.meta.url), 'utf8'),
) as EvalDataset;

function checkCase(caseItem: EvalCase, body: any, status: number): string[] {
  const failures: string[] = [];
  const expected = caseItem.expectation;

  if (status !== expected.status) {
    failures.push(`status ${status} !== ${expected.status}`);
  }
  if (expected.errorCode !== undefined && body?.error?.code !== expected.errorCode) {
    failures.push(`error code ${body?.error?.code ?? 'missing'} !== ${expected.errorCode}`);
  }
  if (expected.sufficientContext !== undefined && body?.sufficientContext !== expected.sufficientContext) {
    failures.push(`sufficientContext ${body?.sufficientContext} !== ${expected.sufficientContext}`);
  }
  if (expected.answer !== undefined && body?.answer !== expected.answer) {
    failures.push('answer mismatch');
  }
  if (
    expected.answerIncludes !== undefined &&
    (typeof body?.answer !== 'string' || !body.answer.includes(expected.answerIncludes))
  ) {
    failures.push('answer missing expected text');
  }

  const citations = Array.isArray(body?.citations) ? body.citations : [];
  if (expected.minCitations !== undefined && citations.length < expected.minCitations) {
    failures.push(`citations ${citations.length} < ${expected.minCitations}`);
  }
  if (expected.maxCitations !== undefined && citations.length > expected.maxCitations) {
    failures.push(`citations ${citations.length} > ${expected.maxCitations}`);
  }
  if (
    expected.citationFilename !== undefined &&
    !citations.some((citation: any) => citation?.filename === expected.citationFilename)
  ) {
    failures.push('citation filename mismatch');
  }

  return failures;
}

async function runCase(caseItem: EvalCase): Promise<string[]> {
  const deps = createTestDeps({
    PROVIDER_MODE: dataset.config.providerMode,
    PROVIDER_MAX_RETRIES: String(dataset.config.maxRetries),
    PROVIDER_TIMEOUT_MS: String(dataset.config.timeoutMs),
  });
  const app = createApp({
    ...deps,
    languageModelProvider: new FakeLanguageModelProvider(caseItem.providerMode),
  });

  for (const document of caseItem.documents) {
    const uploaded = await request(app)
      .post('/documents')
      .attach('file', Buffer.from(document.content), {
        filename: document.filename,
        contentType: document.mimeType,
      });
    if (uploaded.status !== 201 || uploaded.body.status !== 'READY') {
      return [`document upload failed for ${document.filename}`];
    }
  }

  const response = await request(app)
    .post('/ask')
    .send({ question: caseItem.question, topK: dataset.config.topK });

  return checkCase(caseItem, response.body, response.status);
}

async function main(): Promise<void> {
  let failed = 0;

  console.log(`Answer evaluation ${dataset.version}: ${dataset.cases.length} deterministic cases`);
  for (const caseItem of dataset.cases) {
    const failures = await runCase(caseItem);
    if (failures.length === 0) {
      console.log(`PASS ${caseItem.id}`);
    } else {
      failed += 1;
      console.log(`FAIL ${caseItem.id}: ${failures.join('; ')}`);
    }
  }

  if (failed > 0) {
    console.error(`${failed} answer evaluation case(s) failed`);
    process.exitCode = 1;
  } else {
    console.log('All deterministic answer evaluation cases passed');
  }
}

await main();

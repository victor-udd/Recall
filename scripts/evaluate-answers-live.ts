import { readFileSync } from 'node:fs';

interface LiveCase {
  id: string;
  question: string;
  live: boolean;
}

interface LiveDataset {
  cases: LiveCase[];
}

const dataset = JSON.parse(
  readFileSync(new URL('../evals/answers-v1.json', import.meta.url), 'utf8'),
) as LiveDataset;
const baseUrl = process.env.RECALL_BASE_URL ?? 'http://127.0.0.1:3000';

async function main(): Promise<void> {
  const cases = dataset.cases.filter((caseItem) => caseItem.live);
  let failed = 0;

  console.log(`Opt-in live answer review: ${cases.length} cases against ${baseUrl}`);
  console.log('This script prints summaries only; review answer quality manually.');

  for (const caseItem of cases) {
    const response = await fetch(`${baseUrl}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: caseItem.question, topK: 5 }),
    });

    if (!response.ok) {
      failed += 1;
      console.log(`ERROR ${caseItem.id}: HTTP ${response.status}`);
      continue;
    }

    const body = (await response.json()) as {
      sufficientContext: boolean;
      answer: string | null;
      citations: unknown[];
    };
    console.log(
      `${caseItem.id}: sufficientContext=${body.sufficientContext} ` +
        `answerLength=${body.answer?.length ?? 0} citations=${body.citations.length}`,
    );
  }

  if (failed > 0) {
    console.error(`${failed} live evaluation request(s) failed`);
    process.exitCode = 1;
  }
}

await main();

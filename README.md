# Recall

Backend RAG document question-answering API (local MVP).

> **Security limitation:** Recall has no authentication. It is intended for `127.0.0.1` only and must not be exposed publicly or to untrusted clients without authentication and access controls.

## Requirements

Use Node.js 24 LTS (or another Prisma 7-supported Node version). Prisma 7 does not support odd-numbered Node releases such as Node 26.

## Quickstart

```bash
npm install
npm run prisma:generate
npm run dev
```

`GET http://127.0.0.1:3000/health` should return `{"status":"ok"}`.

Recall defaults to deterministic fake providers and requires no Gemini API key. Gemini mode is opt-in via `PROVIDER_MODE=gemini` plus `GEMINI_API_KEY`; automated tests and CI never use it.

## Document ingestion (M2)

Upload a UTF-8 `.txt` or `.md`/`.markdown` file (maximum 2 MiB) with multipart form data:

```bash
curl -F 'file=@notes.md;type=text/markdown' \
  http://127.0.0.1:3000/documents
```

The endpoint normalizes a leading BOM and CRLF/CR line endings to LF, rejects empty, binary, invalid UTF-8, or mismatched MIME/extension files, computes a SHA-256 checksum over the normalized UTF-8 text, and processes the document synchronously. It returns the document ID, status, chunk count, checksum, and a `duplicate` flag. The response does not include the stored document text.

Statuses follow `PENDING → PROCESSING → READY`, or `PROCESSING → FAILED`. If processing fails, the upload response still returns the document ID with `FAILED` and a safe, non-sensitive error message. Only `FAILED` documents can be retried:

```bash
curl -X POST http://127.0.0.1:3000/documents/DOCUMENT_ID/retry
```

Identical uploads are deduplicated by checksum. If a duplicate is inserted concurrently, the database's unique checksum constraint is the final authority. The retried document reuses the same ID and replaces chunks and embeddings atomically, so retries and repeated processing do not create duplicates. Conditional status updates prevent two workers from claiming the same document.

PDF files, authentication, and background queues are deliberately out of scope.

### Chunking

The deterministic chunker targets 500 approximate tokens with 75-token overlap. It prefers paragraph breaks, sentence endings, and Markdown heading boundaries, and records chunk index, character start/end offsets, line start/end offsets, heading path, and approximate token count in each chunk's metadata.

"Token" here means a whitespace-delimited segment, not the tokenizer used by a live embedding model. Long paragraphs, URLs, or text without whitespace can still be split mid-token. The approximation is documented in `src/application/services/chunker.ts`.

### Embeddings

M2 and M3 use the same deterministic fake embedding provider with exactly 768 dimensions. It makes no network calls and requires no credentials. Documents and questions both use the provider's `embed` method with their respective `kind` values; questions are trimmed before embedding, while document chunks retain their stored text and heading title. Vectors are validated for length and finite values before parameterized pgvector writes. Provider calls are batched during ingestion (`EMBEDDING_BATCH_SIZE`, default 16) and bounded by `PROVIDER_TIMEOUT_MS` (default 10 seconds). Provider errors are stored and returned using safe messages only; stack traces, keys, and infrastructure details are never exposed through API responses.

Full endpoint documentation is available at `GET /openapi.json`.

## Retrieval engine (M3)

Retrieve relevant context for a question:

```bash
curl -X POST http://127.0.0.1:3000/retrieve \
  -H 'Content-Type: application/json' \
  -d '{"question":"What does Recall store?","topK":5}'
```

The request body accepts a non-empty `question` of at most 2,000 characters and an optional integer `topK` from 1 to 10. Unknown fields are rejected.

Example response:

```json
{
  "question": "What does Recall store?",
  "sufficientContext": true,
  "resultCount": 1,
  "results": [
    {
      "chunkId": "…",
      "documentId": "…",
      "filename": "notes.md",
      "ordinal": 0,
      "content": "Recall stores documents and chunks in PostgreSQL.",
      "metadata": {
        "index": 0,
        "charStart": 0,
        "charEnd": 52,
        "lineStart": 1,
        "lineEnd": 1,
        "headingPath": [],
        "approxTokens": 8
      },
      "similarity": 0.42
    }
  ],
  "topK": 5,
  "similarityThreshold": 0.12
}
```

`POST /retrieve` returns chunks only; it never generates or returns an answer. `sufficientContext` is `true` only when at least one chunk clears the similarity threshold. When nothing qualifies, `results` is empty and the endpoint does not fill `topK` with unrelated chunks.

### Architecture

- `EmbedQuestion` validates the question, calls the injected `EmbeddingProvider` with `kind: 'query'`, enforces the 768-dimension contract, and converts provider failures/timeouts into safe domain errors.
- `RetrieveDocuments` validates `topK`, applies the configured threshold, ranks matches, and returns source references and metadata. It has no Express, Prisma, or Gemini SDK dependency.
- `PrismaEmbeddingStore.search` keeps DB-specific SQL in infrastructure. It uses parameterized SQL with `1 - (vector <=> query)` as cosine similarity, orders by cosine distance ascending (`<=>`), filters `READY` documents by status, requires the same embedding model and dimensions, and relies on cascading deletes for removed documents/chunks.
- `retrieveRouter` is thin: Zod validates the request and the use case is injected through `createApp` using the existing DI pattern. Request IDs, structured logs, and error middleware are unchanged.

### Similarity and configuration

pgvector's `<=>` operator returns cosine **distance**, where smaller is better. Recall reports cosine **similarity** as `1 - distance`, where larger is better. The SQL filter is `similarity >= MIN_SIMILARITY` and the SQL ordering is `distance ASC`, so the threshold direction matches the ranking.

`TOP_K` defaults to 5 and is capped at 10. `MIN_SIMILARITY` defaults to `0.12` and accepts values from 0 to 1. The default is based on the deterministic fake provider's measured eval scores: known-relevant pairs score roughly 0.12–0.63, while unrelated pairs with distinctive vocabulary score 0. The threshold preserves all annotated positives while rejecting zero-overlap chunks. Live embedding models use different score distributions, so the threshold must be recalibrated when Gemini embeddings are introduced; it is intentionally configurable rather than hard-coded.

Configuration is validated in `parseEnv` and again by `validateRetrievalConfig` in the use-case constructor. Invalid values fail fast instead of being silently clamped.

### Performance

- Retrieval performs one parameterized vector query; there is no second lookup for document metadata.
- The existing `Embedding_vector_hnsw_idx` uses `vector_cosine_ops`, matching the query operator.
- `topK` bounds the returned rows and JSON size; the default server JSON body limit is 64 KB.
- Prisma's existing pg adapter pool is reused, and the server disconnects it during graceful shutdown.
- No Redis, external vector database, or new index was introduced. No additional tuning was needed at the current synthetic corpus size.

## Retrieval evaluation

`evals/retrieval-v1.json` is a synthetic dataset for M3 retrieval quality. Version 1.1 preserves all ten original v1.0 examples and adds five answerable questions plus five unanswerable questions. It also records explicit evaluation config. The eval uses 20-token chunks with 4-token overlap because the synthetic documents are short; the production default remains 500/75. This makes chunk-level ranking observable without rewriting the dataset into artificially long documents.

Run the evaluation against the real PostgreSQL/pgvector database:

```bash
npm run eval:retrieval
```

The script ingests the synthetic documents through `POST /documents`, asks every question through `POST /retrieve`, cleans up its own `eval-retrieval-v1-` documents, and reruns the entire pipeline to verify repeatability. It uses deterministic fake embeddings and makes no Gemini calls.

Methodology:

- **Relevance** is judged at the annotated source-document level: a returned chunk is relevant if it belongs to a document listed in `relevantSources`. Excerpts and heading paths are human-readable evidence; they are not exact-match keys because chunk boundaries can split an excerpt.
- **Recall@K** is the fraction of annotated source documents found in the top K results.
- **Precision@K** is the fraction of returned chunks that belong to an annotated source document.
- **MRR** is the reciprocal of the rank of the first relevant chunk, averaged over answerable questions.
- **Sufficient-context accuracy** checks that answerable questions return context and unanswerable questions return none.
- **False-positive rate** is the fraction of unanswerable questions that returned at least one chunk.
- **Repeatability** compares ordered logical document IDs, chunk ordinals, and rounded similarities across two complete runs.

Limitations: the corpus is small and synthetic; fake embeddings are lexical bag-of-words vectors, not semantic embeddings; common stop words can create spurious similarity, so unanswerable examples avoid them; metrics depend on the chosen threshold and chunk size. The evaluation measures retrieval only, not answer quality or citations.

## Answer generation (M4)

Ask a question and receive a citation-backed answer:

```bash
curl -X POST http://127.0.0.1:3000/ask \
  -H 'Content-Type: application/json' \
  -d '{"question":"What does Recall store?","topK":5}'
```

The request body accepts the same `question` and `topK` rules as `POST /retrieve`; unknown fields are rejected with `400`.

When retrieval finds no chunk above the similarity threshold, the API skips the language model entirely and returns:

```json
{
  "question": "What does Recall store?",
  "sufficientContext": false,
  "answer": null,
  "citations": []
}
```

When context is sufficient, the response contains a non-null `answer` and citations whose `chunkId`, `documentId`, `filename`, and `ordinal` exactly match retrieved chunks. Structured provider output is parsed and validated before it is returned. Missing, empty, malformed, schema-invalid, or non-member-citation output is retried within configured bounds and then returned as a safe `422`. Retrieval/storage failures return `503`; invalid requests return `400`.

Citation validation is referential-integrity validation only. It proves that a citation points at a retrieved chunk; it does **not** prove that the answer text is factually entailed by that chunk.

Generation uses one overall deadline covering all attempts and backoff waits. If a caller supplies an explicit `AbortSignal`, that signal takes precedence and no competing timeout is started. SDK retries are disabled so application-level retries remain the only retry mechanism.

`evals/answers-v1.json` contains deterministic answer-quality cases: single-chunk and multi-chunk answers, insufficient context, distractor chunks, malformed output, and invalid citations. Run them with:

```bash
npm run eval:answers
```

The evaluation uses in-memory storage and fake providers only, makes no Gemini calls, and prints case summaries without document contents. Automated tests and CI also use deterministic fake language models.

For manual review against a locally running Gemini-backed server, run the opt-in script:

```bash
npm run eval:answers:live
```

It calls `POST /ask` over HTTP, prints only answer/citation summaries, and is never part of the default test suite. Do not claim real Gemini answer quality was evaluated unless this script was actually run against a Gemini-backed service and the outputs were reviewed.

Rate limiting is local and in-memory (`APP_RATE_LIMIT_PER_MINUTE`, default 60 requests/minute per client IP). It is single-process only: not shared across instances/containers/workers and not a substitute for authentication.

## Provider modes and embedding spaces

`PROVIDER_MODE=fake` is the default and is used by automated tests/CI. It uses deterministic local fake embedding/answer providers, requires no API key, and makes no network calls.

`PROVIDER_MODE=gemini` is opt-in for manual/live runs. It uses real Gemini adapters (`GeminiEmbeddingProvider` + `GeminiLanguageModelProvider`) with `EMBEDDING_MODEL` (default `gemini-embedding-2`) and `LLM_MODEL` (default `gemini-3.5-flash-lite`). `GEMINI_API_KEY` is required. Keep the key only in `.env` (gitignored); do not print or commit it.

To switch modes:
1. Set `PROVIDER_MODE=fake` or `PROVIDER_MODE=gemini` in `.env` (or process env).
2. For Gemini, set `GEMINI_API_KEY` and optionally `EMBEDDING_MODEL` / `LLM_MODEL`.
3. If switching between fake and Gemini embeddings, delete/reprocess existing documents before asking questions. Stored vectors from different embedding spaces must not be mixed.

Fake embeddings and Gemini embeddings are incompatible vector spaces. Recall stores the embedding model and dimensions with every vector. Retrieval searches only vectors from the active provider and fails closed with `503` + `EMBEDDING_SPACE_MISMATCH` when READY data exists in another space. `MIN_SIMILARITY` may need recalibration when moving from fake lexical vectors to real semantic embeddings.

## Local database

The local database runs in Docker using `pgvector/pgvector:pg16`.

```bash
npm run db:up
npm run prisma:migrate
npm run prisma:generate
```

Copy `.env.example` to `.env` if you need to override local settings. `prisma.config.ts` loads `DATABASE_URL` from that file for Prisma CLI commands, and the app passes the same URL to the PostgreSQL driver adapter.

The Prisma 7 client is generated into `src/generated/prisma` and is not committed. The generator explicitly uses ESM with `.js` import specifiers so both `tsx` development and the compiled Node build resolve the generated files. Run `npm run prisma:generate` after installing dependencies and whenever `prisma/schema.prisma` changes. Only infrastructure adapters import the generated client or `@prisma/adapter-pg`; domain and application code depends on ports only.

The initial migration enables the `vector` extension, creates `Document`, `Chunk`, and `Embedding` tables, configures `vector(768)`, and adds an HNSW index with `vector_cosine_ops`. It is preserved from the Prisma 6 setup and requires no destructive migration.

Use `npm run db:down` to stop the database container.

## Evaluation

Manual live-provider evaluation (Gemini mode, not CI) was run on 2026-12-19 using `npm run eval` against a temporary local database with two ingested documents (`eval/docs/README.md`, `eval/docs/recall-operational-notes.txt`) and 10 questions (`eval/questions.json`, including 2 unanswerable).

Results (from `eval/results.md`):
- Retrieval hit rate (answerable): 8/8 (100.0%)
- Valid citation rate: 10/10 (100.0%)
- Correct refusals (unanswerable): 2/2 (100.0%)
- Average latency: 1839 ms

This is small manual evidence, not a benchmark. CI/tests use fake providers only.

See [`eval/results.md`](eval/results.md).

## Checks

```bash
npm run typecheck
npm test
npm run test:unit
npm run test:integration
npm run eval:retrieval
npm run eval:answers
npm audit --audit-level=high
```

Database integration tests and the evaluation script require the pgvector container to be running and migrations to have been applied. They use fake providers only and make no Gemini API calls. Vitest runs test files serially so separate Prisma pools do not contend for the shared local database.

Copy `.env.example` to `.env` to override local settings.

## Known limitations

- Fake embeddings are deterministic lexical vectors, not semantic embeddings.
- Retrieval and `/ask` are synchronous; there are no background answer jobs.
- Only `READY` documents are searchable; failed or pending documents return no chunks.
- The fake provider includes stop words; a live provider should replace this before production use.
- Citation validation checks membership in retrieved chunks, not factual entailment.
- No authentication, distributed rate limiting, PDF support, or background queues are implemented.

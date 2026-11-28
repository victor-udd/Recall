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

Recall runs with deterministic fake providers and requires no Gemini API key. Live Gemini testing is optional and comes later.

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

PDF files, retrieval, `/ask`, answer generation, Gemini calls, authentication, and background queues are deliberately out of scope.

### Chunking

The deterministic chunker targets 500 approximate tokens with 75-token overlap. It prefers paragraph breaks, sentence endings, and Markdown heading boundaries, and records chunk index, character start/end offsets, line start/end offsets, heading path, and approximate token count in each chunk's metadata.

"Token" here means a whitespace-delimited segment, not the tokenizer used by a live embedding model. Long paragraphs, URLs, or text without whitespace can still be split mid-token. The approximation is documented in `src/application/services/chunker.ts`.

### Embeddings

M2 uses a deterministic fake embedding provider with exactly 768 dimensions. It makes no network calls and requires no credentials. Vectors are validated for length and finite values before parameterized pgvector writes. Provider calls are batched (`EMBEDDING_BATCH_SIZE`, default 16) and bounded by `PROVIDER_TIMEOUT_MS` (default 10 seconds). Provider errors are stored and returned using safe messages only; stack traces, keys, and infrastructure details are never exposed through API responses.

Full endpoint documentation is available at `GET /openapi.json`.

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

## Retrieval evaluation dataset

`evals/retrieval-v1.json` contains ten synthetic question/relevant-source examples for future M3 retrieval evaluation. It is data only; M2 does not implement retrieval or answer generation.

## Checks

```bash
npm run typecheck
npm test
npm run test:unit
npm run test:integration
npm audit --audit-level=high
```

Database integration tests require the pgvector container to be running and migrations to have been applied. They use fake providers only and make no Gemini API calls. Vitest runs test files serially so separate Prisma pools do not contend for the shared local database.

Copy `.env.example` to `.env` to override local settings.

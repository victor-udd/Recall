# Recall

Backend RAG document question-answering API (local MVP).

> **Security limitation:** Recall has no authentication. It is intended for `127.0.0.1` only and must not be exposed publicly or to untrusted clients without authentication and access controls.

## Quickstart

```bash
npm install
npm run dev
```

`GET http://127.0.0.1:3000/health` should return `{"status":"ok"}`.

Recall runs with deterministic fake providers and requires no Gemini API key. Live Gemini testing is optional and comes later.

## Local database (M1)

The local database runs in Docker using `pgvector/pgvector:pg16`.

```bash
npm run db:up
npm run prisma:migrate
npm run prisma:generate
```

The initial migration enables the `vector` extension, creates `Document`, `Chunk`, and `Embedding` tables, configures `vector(768)`, and adds an HNSW index with `vector_cosine_ops`.

Use `npm run db:down` to stop the database container.

## Checks

```bash
npm run typecheck
npm test
npm run test:unit
npm run test:integration
```

Database integration tests require the pgvector container to be running and migrations to have been applied. They use fake providers only and make no Gemini API calls.

Copy `.env.example` to `.env` to override local settings.

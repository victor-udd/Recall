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

## Local database

The local database runs in Docker using `pgvector/pgvector:pg16`.

```bash
npm run db:up
npm run prisma:migrate
npm run prisma:generate
```

Copy `.env.example` to `.env` if you need to override local settings. `prisma.config.ts` loads `DATABASE_URL` from that file for Prisma CLI commands, and the app passes the same URL to the PostgreSQL driver adapter.

The Prisma 7 client is generated into `src/generated/prisma` and is not committed. Run `npm run prisma:generate` after installing dependencies and whenever `prisma/schema.prisma` changes. Only infrastructure adapters import the generated client or `@prisma/adapter-pg`; domain and application code depends on ports only.

The initial migration enables the `vector` extension, creates `Document`, `Chunk`, and `Embedding` tables, configures `vector(768)`, and adds an HNSW index with `vector_cosine_ops`. It is preserved from the Prisma 6 setup and requires no destructive migration.

Use `npm run db:down` to stop the database container.

## Checks

```bash
npm run typecheck
npm test
npm run test:unit
npm run test:integration
npm audit --audit-level=high
```

Database integration tests require the pgvector container to be running and migrations to have been applied. They use fake providers only and make no Gemini API calls.

Copy `.env.example` to `.env` to override local settings.

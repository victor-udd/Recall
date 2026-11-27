# Recall

Backend RAG document question-answering API (local MVP).

> **Security limitation:** Recall has no authentication. It is intended for `127.0.0.1` only and must not be exposed publicly or to untrusted clients without authentication and access controls.

## M0 quickstart

```bash
npm install
npm run dev
```

`GET http://127.0.0.1:3000/health` should return `{"status":"ok"}`.

M0 runs with deterministic fake providers and requires no Gemini API key. Live Gemini testing is optional and comes later.

## Checks

```bash
npm run typecheck
npm test
```

Copy `.env.example` to `.env` to override local settings.

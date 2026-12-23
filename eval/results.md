# Live Evaluation Results

This file was generated from a manual live-provider run. It is not CI evidence.

## Setup

- Provider mode: `gemini`
- Embedding provider: `GeminiEmbeddingProvider` (`gemini-embedding-2`)
- Language model provider: `GeminiLanguageModelProvider` (`gemini-3.5-flash-lite`)
- Documents ingested:
  - `README.md` -> status=`READY`, chunks=5
  - `recall-operational-notes.txt` -> status=`READY`, chunks=1

## Summary

- Retrieval hit rate (answerable): 8/8 = 100.0%
- Valid citation rate: 10/10 = 100.0%
- Correct refusals (unanswerable): 2/2 = 100.0%
- Average latency: 1839 ms

## Per-question results

### q01 (answerable)

- Question: What host and port does Recall bind to by default, and what security limitation does the README state?
- Latency: 2008 ms
- sufficientContext: true
- Retrieval hit: true
- Citations: 1 (valid 1)
- Answer: Recall is intended for 127.0.0.1 only and has no authentication, meaning it must not be exposed publicly or to untrusted clients without authentication and access controls.
- Citation sources:
  - README.md#0 (55b27b1b-0c39-491a-a0ac-cb15f0add31a)

### q02 (answerable)

- Question: Which PostgreSQL extension and index type does Recall use for vector similarity search?
- Latency: 1701 ms
- sufficientContext: true
- Retrieval hit: true
- Citations: 2 (valid 2)
- Answer: Recall uses the pgvector extension for PostgreSQL and an HNSW index type with vector_cosine_ops for vector similarity search.
- Citation sources:
  - README.md#2 (4e91c86c-5409-4b20-bf45-d133fb254564)
  - README.md#4 (ea14dcf9-e765-4220-a712-8304f2f353f2)

### q03 (answerable)

- Question: What are the default chunk size and chunk overlap settings, and how are tokens approximated?
- Latency: 2284 ms
- sufficientContext: true
- Retrieval hit: true
- Citations: 1 (valid 1)
- Answer: The production default chunk size is 500 approximate tokens with a 75-token overlap. A "token" is defined as a whitespace-delimited segment rather than the tokenizer used by a live embedding model.
- Citation sources:
  - README.md#0 (55b27b1b-0c39-491a-a0ac-cb15f0add31a)

### q04 (answerable)

- Question: What endpoint serves the OpenAPI JSON document?
- Latency: 1895 ms
- sufficientContext: true
- Retrieval hit: true
- Citations: 1 (valid 1)
- Answer: The OpenAPI JSON document is served at the GET /openapi.json endpoint.
- Citation sources:
  - README.md#0 (55b27b1b-0c39-491a-a0ac-cb15f0add31a)

### q05 (answerable)

- Question: What does the /ask endpoint return when no chunk clears the similarity threshold?
- Latency: 1822 ms
- sufficientContext: true
- Retrieval hit: true
- Citations: 2 (valid 2)
- Answer: When no chunk clears the similarity threshold, the /ask endpoint skips the language model entirely and returns sufficientContext as false, answer as null, and an empty citations array.
- Citation sources:
  - README.md#3 (fc3cea09-8344-4086-bea3-c6d0fe9a66be)
  - recall-operational-notes.txt#0 (714fca92-0bad-46d7-a793-0678d4690e0b)

### q06 (answerable)

- Question: How does Recall prevent mixing embeddings from different vector spaces?
- Latency: 1984 ms
- sufficientContext: true
- Retrieval hit: true
- Citations: 1 (valid 1)
- Answer: Recall prevents mixing embeddings from different vector spaces by storing the embedding model and dimensions with every vector, searching only vectors from the active provider, and failing closed with a 503 error and EMBEDDING_SPACE_MISMATCH if READY data exists in another space.
- Citation sources:
  - README.md#4 (ea14dcf9-e765-4220-a712-8304f2f353f2)

### q07 (answerable)

- Question: Which embedding and language models does Recall use in Gemini mode, and what must be done when switching embedding providers?
- Latency: 1860 ms
- sufficientContext: true
- Retrieval hit: true
- Citations: 1 (valid 1)
- Answer: In Gemini mode, Recall uses real Gemini adapters, specifically using the embedding model `gemini-embedding-2` (configurable via `EMBEDDING_MODEL`) and the language model `gemini-3.5-flash-lite` (configurable via `LLM_MODEL`). When switching embedding providers (such as between fake and Gemini), existing documents must be deleted and reprocessed because fake and Gemini vectors are incompatible vector spaces that must not be mixed.
- Citation sources:
  - README.md#3 (fc3cea09-8344-4086-bea3-c6d0fe9a66be)

### q08 (answerable)

- Question: According to the operational notes, what happens during document upload before a document is marked READY?
- Latency: 1773 ms
- sufficientContext: true
- Retrieval hit: true
- Citations: 1 (valid 1)
- Answer: When a user uploads a plain text or Markdown file, Recall normalizes the text, computes a checksum, chunks the document, creates embeddings, and marks the document READY when processing succeeds.
- Citation sources:
  - recall-operational-notes.txt#0 (714fca92-0bad-46d7-a793-0678d4690e0b)

### q09 (unanswerable)

- Question: What is the capital of France?
- Latency: 1506 ms
- sufficientContext: false
- Retrieval hit: n/a
- Citations: 0 (valid 0)
- Answer: null

### q10 (unanswerable)

- Question: What database password does Recall use in production deployments?
- Latency: 1556 ms
- sufficientContext: false
- Retrieval hit: n/a
- Citations: 0 (valid 0)
- Answer: null

## Notes

- Retrieval hit means at least one expected source chunk for an answerable question appeared in the top-k retrieved results.
- Valid citation means the citation chunkId existed in retrieved results and its document/filename/ordinal matched the retrieved chunk.
- This is a small manual eval (10 questions, 2 documents). It is evidence, not a benchmark.

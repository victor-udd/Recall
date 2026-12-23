export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'Recall API',
    version: '0.1.0',
    description:
      'Local RAG document question-answering API. This MVP has no authentication and must not be exposed publicly or to untrusted clients.',
  },
  servers: [{ url: 'http://127.0.0.1:3000', description: 'Local development' }],
  paths: {
    '/health': {
      get: {
        operationId: 'health',
        summary: 'Liveness check',
        responses: {
          '200': {
            description: 'Service is running',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['status'],
                  properties: { status: { type: 'string', const: 'ok' } },
                },
              },
            },
          },
        },
      },
    },
    '/openapi.json': {
      get: {
        operationId: 'openapi',
        summary: 'OpenAPI document',
        responses: {
          '200': { description: 'OpenAPI specification', content: { 'application/json': {} } },
        },
      },
    },
    '/documents': {
      post: {
        operationId: 'uploadDocument',
        summary: 'Upload a plain-text or Markdown document',
        description:
          'Uploads a UTF-8 file, normalizes line endings, deduplicates by SHA-256 checksum, and processes it synchronously with the configured embedding provider. PDF files are not supported.',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['file'],
                properties: {
                  file: {
                    type: 'string',
                    format: 'binary',
                    description: 'A .txt or .md/.markdown file up to 2 MiB',
                  },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Document accepted, processed, or returned from the checksum cache',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/DocumentResponse' } } },
          },
          '400': { $ref: '#/components/responses/BadRequest' },
          '413': { $ref: '#/components/responses/PayloadTooLarge' },
          '415': { $ref: '#/components/responses/UnsupportedMediaType' },
          '422': { $ref: '#/components/responses/ProcessingFailed' },
        },
      },
    },
    '/documents/{id}/retry': {
      post: {
        operationId: 'retryDocument',
        summary: 'Retry processing a FAILED document',
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          '200': {
            description: 'Document processing completed',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/DocumentResponse' } } },
          },
          '400': { $ref: '#/components/responses/BadRequest' },
          '404': { $ref: '#/components/responses/NotFound' },
          '409': { $ref: '#/components/responses/StatusConflict' },
          '422': { $ref: '#/components/responses/ProcessingFailed' },
        },
      },
    },
    '/retrieve': {
      post: {
        operationId: 'retrieveDocuments',
        summary: 'Retrieve relevant document chunks for a question',
        description:
          'Embeds the question with the same configured provider used for documents, searches READY chunks with pgvector cosine similarity, and applies the configured threshold. Vectors from incompatible embedding spaces are never mixed. This endpoint does not generate an answer.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['question'],
                properties: {
                  question: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 2000,
                    description: 'Question to embed and retrieve context for',
                  },
                  topK: {
                    type: 'integer',
                    minimum: 1,
                    maximum: 10,
                    description: 'Maximum number of chunks to return; overrides the configured default',
                  },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Ranked retrieval results, possibly empty when context is insufficient',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/RetrievalResponse' } } },
          },
          '400': { $ref: '#/components/responses/BadRequest' },
          '422': { $ref: '#/components/responses/RetrievalProviderFailed' },
          '503': { $ref: '#/components/responses/RetrievalUnavailable' },
        },
      },
    },
    '/ask': {
      post: {
        operationId: 'askQuestion',
        summary: 'Retrieve context and return a grounded answer with citations',
        description:
          'Validates the question, retrieves context with the configured embedding provider, skips generation when context is insufficient, and validates structured provider output before responding. Citation validation only checks that references belong to retrieved chunks; it does not prove factual grounding.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['question'],
                properties: {
                  question: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 2000,
                    description: 'Question to answer from stored documents',
                  },
                  topK: {
                    type: 'integer',
                    minimum: 1,
                    maximum: 10,
                    description: 'Maximum number of chunks to retrieve; overrides the configured default',
                  },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Answer result, including the insufficient-context case',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AskResponse' } } },
          },
          '400': { $ref: '#/components/responses/BadRequest' },
          '422': { $ref: '#/components/responses/AnswerGenerationFailed' },
          '503': { $ref: '#/components/responses/RetrievalUnavailable' },
        },
      },
    },
  },
  components: {
    schemas: {
      DocumentStatus: {
        type: 'string',
        enum: ['PENDING', 'PROCESSING', 'READY', 'FAILED'],
      },
      DocumentResponse: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id',
          'filename',
          'mimeType',
          'sizeBytes',
          'checksum',
          'status',
          'chunkCount',
          'duplicate',
        ],
        properties: {
          id: { type: 'string', format: 'uuid' },
          filename: { type: 'string' },
          mimeType: { type: 'string' },
          sizeBytes: { type: 'integer' },
          checksum: { type: 'string', pattern: '^[a-f0-9]{64}$' },
          status: { $ref: '#/components/schemas/DocumentStatus' },
          chunkCount: { type: 'integer' },
          errorCode: { type: ['string', 'null'] },
          errorMessage: { type: ['string', 'null'] },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
          processedAt: { type: ['string', 'null'], format: 'date-time' },
          duplicate: { type: 'boolean' },
          processingError: {
            type: 'object',
            additionalProperties: false,
            required: ['code', 'message'],
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
            },
          },
        },
      },
      RetrievedChunk: {
        type: 'object',
        additionalProperties: false,
        required: [
          'chunkId',
          'documentId',
          'filename',
          'ordinal',
          'content',
          'metadata',
          'similarity',
        ],
        properties: {
          chunkId: { type: 'string', format: 'uuid' },
          documentId: { type: 'string', format: 'uuid' },
          filename: { type: 'string' },
          ordinal: { type: 'integer', minimum: 0 },
          content: { type: 'string' },
          metadata: { type: 'object', additionalProperties: true },
          similarity: { type: 'number', minimum: 0, maximum: 1 },
        },
      },
      RetrievalResponse: {
        type: 'object',
        additionalProperties: false,
        required: [
          'question',
          'sufficientContext',
          'resultCount',
          'results',
          'topK',
          'similarityThreshold',
        ],
        properties: {
          question: { type: 'string' },
          sufficientContext: { type: 'boolean' },
          resultCount: { type: 'integer', minimum: 0 },
          results: {
            type: 'array',
            items: { $ref: '#/components/schemas/RetrievedChunk' },
          },
          topK: { type: 'integer', minimum: 1, maximum: 10 },
          similarityThreshold: { type: 'number', minimum: 0, maximum: 1 },
        },
      },
      AnswerCitation: {
        type: 'object',
        additionalProperties: false,
        required: ['chunkId', 'documentId', 'filename', 'ordinal'],
        properties: {
          chunkId: { type: 'string' },
          documentId: { type: 'string' },
          filename: { type: 'string' },
          ordinal: { type: 'integer', minimum: 0 },
        },
      },
      AskResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['question', 'sufficientContext', 'answer', 'citations'],
        properties: {
          question: { type: 'string' },
          sufficientContext: { type: 'boolean' },
          answer: { type: ['string', 'null'] },
          citations: {
            type: 'array',
            items: { $ref: '#/components/schemas/AnswerCitation' },
          },
        },
      },
      ErrorResponse: {
        type: 'object',
        additionalProperties: false,
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            additionalProperties: false,
            required: ['code', 'message', 'requestId'],
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: {},
              requestId: { type: 'string' },
            },
          },
        },
      },
    },
    responses: {
      BadRequest: {
        description: 'Invalid request or document content',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
      },
      PayloadTooLarge: {
        description: 'Document exceeds the upload limit',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
      },
      UnsupportedMediaType: {
        description: 'Unsupported MIME type',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
      },
      NotFound: {
        description: 'Document not found',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
      },
      StatusConflict: {
        description: 'Invalid status transition',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
      },
      ProcessingFailed: {
        description: 'Document processing failed safely',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
      },
      RetrievalProviderFailed: {
        description: 'Question embedding failed safely',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
      },
      RetrievalUnavailable: {
        description: 'Retrieval storage is temporarily unavailable',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
      },
      AnswerGenerationFailed: {
        description: 'Answer generation failed or produced invalid output',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
      },
    },
  },
} as const;

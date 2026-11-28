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
          'Uploads a UTF-8 file, normalizes line endings, deduplicates by SHA-256 checksum, and processes it synchronously with fake providers. PDF files are not supported.',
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
    },
  },
} as const;

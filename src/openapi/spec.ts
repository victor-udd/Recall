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
  },
  components: {
    schemas: {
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
  },
} as const;

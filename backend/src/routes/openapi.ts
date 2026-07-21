export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'MovieChat API',
    version: '1.0.0',
    description: 'AI-powered movie discovery and chat API',
  },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          success: { const: false },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              requestId: { type: 'string' },
            },
          },
        },
      },
    },
  },
  paths: {
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Register a user',
        responses: {
          '201': { description: 'Registered' },
          '422': { description: 'Validation error' },
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Log in',
        responses: {
          '200': { description: 'Token pair' },
          '401': { description: 'Invalid credentials' },
        },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Rotate a refresh token',
        responses: { '200': { description: 'New token pair' } },
      },
    },
    '/users/me': {
      get: {
        tags: ['Users'],
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Current profile' } },
      },
    },
    '/conversations': {
      get: {
        tags: ['Conversations'],
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Cursor page' } },
      },
      post: {
        tags: ['Conversations'],
        security: [{ bearerAuth: [] }],
        responses: { '201': { description: 'Created' } },
      },
    },
    '/chat/{conversationId}/stream': {
      post: {
        tags: ['Chat'],
        summary: 'Stream an assistant response using SSE',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'conversationId',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: { '200': { description: 'text/event-stream' } },
      },
    },
    '/movies/search': {
      get: {
        tags: ['Movies'],
        parameters: [
          { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'TMDB results' } },
      },
    },
    '/search': {
      get: {
        tags: ['Search'],
        summary: 'Hybrid knowledge search',
        parameters: [
          { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'Ranked chunks' } },
      },
    },
  },
} as const;

import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { createTestDeps } from '../helpers/testDeps.js';

const app = createApp(createTestDeps());

describe('M0 HTTP app', () => {
  it('returns health with a request ID', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
    expect(response.headers['x-request-id']).toMatch(/^[A-Za-z0-9._-]+$/);
  });

  it('preserves a valid caller request ID', async () => {
    const response = await request(app).get('/health').set('x-request-id', 'integration-test-1');

    expect(response.headers['x-request-id']).toBe('integration-test-1');
  });

  it('serves the OpenAPI skeleton with the no-auth warning', async () => {
    const response = await request(app).get('/openapi.json');

    expect(response.status).toBe(200);
    expect(response.body.openapi).toBe('3.1.0');
    expect(response.body.info.description).toContain('no authentication');
    expect(response.body.paths).toHaveProperty('/health');
  });

  it('normalizes unknown routes', async () => {
    const response = await request(app).get('/missing');

    expect(response.status).toBe(404);
    expect(response.body.error).toMatchObject({
      code: 'NOT_FOUND',
      message: 'Route not found',
    });
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
  });

  it('normalizes invalid JSON', async () => {
    const response = await request(app)
      .post('/health')
      .set('content-type', 'application/json')
      .send('{');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_JSON');
  });
});

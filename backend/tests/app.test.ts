import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { errorHandler } from '../src/http/errors.js';
import { requestIdMiddleware } from '../src/http/request-id.js';
import { clearReadinessChecks, registerReadinessCheck } from '../src/readiness.js';

const app = createApp();

describe('health and readiness', () => {
  beforeEach(() => clearReadinessChecks());
  afterEach(() => clearReadinessChecks());

  it('returns a versioned health envelope with a request id', async () => {
    const response = await request(app).get('/api/v1/health').expect(200);

    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.body.data).toMatchObject({
      status: 'ok',
      service: 'insurecore-api',
      version: '0.1.0',
    });
    expect(response.body.data.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(response.body.meta.requestId).toBe(response.headers['x-request-id']);
  });

  it('echoes a safe caller-supplied request id', async () => {
    const response = await request(app)
      .get('/api/v1/health')
      .set('X-Request-Id', 'client-request-123')
      .expect(200);

    expect(response.headers['x-request-id']).toBe('client-request-123');
    expect(response.body.meta.requestId).toBe('client-request-123');
  });

  it('replaces an unsafe request id instead of reflecting it', async () => {
    const response = await request(app)
      .get('/api/v1/health')
      .set('X-Request-Id', 'bad id!')
      .expect(200);

    expect(response.headers['x-request-id']).not.toBe('bad id!');
    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('reports ready when no external dependency is registered', async () => {
    const response = await request(app).get('/api/v1/ready').expect(200);

    expect(response.body.data.status).toBe('ready');
    expect(response.body.data.checks).toEqual([
      { name: 'core', status: 'ok', detail: 'no external dependencies required yet' },
    ]);
  });

  it('fails closed when a readiness probe fails', async () => {
    registerReadinessCheck({
      name: 'database',
      run: async () => ({ status: 'fail', detail: 'connection refused' }),
    });

    const response = await request(app).get('/api/v1/ready').expect(503);

    expect(response.body.data.status).toBe('not_ready');
    expect(response.body.data.checks).toContainEqual({
      name: 'database',
      status: 'fail',
      detail: 'connection refused',
    });
  });
});

describe('HTTP contract', () => {
  it('returns a consistent 404 error envelope without stack traces', async () => {
    const response = await request(app).get('/api/v1/does-not-exist').expect(404);
    const requestId = response.headers['x-request-id'];

    expect(response.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Route GET /api/v1/does-not-exist was not found',
        requestId,
      },
    });
    expect(JSON.stringify(response.body)).not.toContain('stack');
  });

  it('returns 400 for malformed JSON bodies', async () => {
    const response = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":')
      .expect(400);

    expect(response.body.error.code).toBe('BAD_REQUEST');
    expect(response.body.error.message).toBe('Malformed JSON request body');
  });

  it('sets baseline security headers and hides Express', async () => {
    const response = await request(app).get('/api/v1/health').expect(200);

    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('allows configured CORS origins', async () => {
    const response = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:3000')
      .expect(200);

    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  });

  it('rejects unconfigured CORS origins with a FORBIDDEN envelope', async () => {
    const response = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'https://evil.example')
      .expect(403);

    expect(response.body.error.code).toBe('FORBIDDEN');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('never leaks internal error messages or stacks to clients', async () => {
    const boomApp = express();
    boomApp.use(requestIdMiddleware);
    boomApp.get('/boom', () => {
      throw new Error('database password is hunter2');
    });
    boomApp.use(errorHandler);

    const response = await request(boomApp).get('/boom').expect(500);

    expect(response.body.error).toMatchObject({
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
    });
    expect(JSON.stringify(response.body)).not.toContain('hunter2');
    expect(JSON.stringify(response.body)).not.toContain('database password');
  });
});

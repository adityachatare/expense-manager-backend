import { createHash } from 'node:crypto';
import express from 'express';
import pg from 'pg';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/create-app.js';
import { AppError } from '../src/errors.js';
import { errorHandler } from '../src/middleware/errors.js';
import { requestId } from '../src/middleware/requestId.js';
import { MemoryPhotoStore } from '../src/providers/photoStore.js';
import { memoryLogger, validEnv } from './helpers.js';

function setup() {
  const { logger, output } = memoryLogger();
  // Nothing listens on this port, so any use of the database would fail.
  const pool = new pg.Pool({ connectionString: 'postgres://127.0.0.1:1/none' });
  const emailSender = { send: () => Promise.reject(new Error('not used')) };
  const photoStore = new MemoryPhotoStore();
  const waitUntil = () => undefined;
  const config = loadConfig(validEnv());
  return { app: createApp({ config, pool, logger, emailSender, photoStore, waitUntil }), output };
}

/** A small app with the real middleware and one route that throws `err`. */
function throwingApp(err: unknown) {
  const { logger, output } = memoryLogger();
  const app = express();
  app.use(requestId(logger));
  app.get('/', () => {
    throw err;
  });
  app.use(errorHandler);
  return { app, output };
}

describe('app', () => {
  it('answers the health check without the database', async () => {
    const res = await request(setup().app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('sends security headers, no CORS headers and no caching', async () => {
    const { headers } = await request(setup().app)
      .get('/health')
      .set('Origin', 'https://evil.test');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['cache-control']).toBe('no-store');
    expect(headers).not.toHaveProperty('access-control-allow-origin');
    expect(headers).not.toHaveProperty('x-powered-by');
  });

  it('returns the error shape for an unknown route', async () => {
    const res = await request(setup().app).get('/v1/nothing');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Not found',
        requestId: res.headers['x-request-id'],
      },
    });
  });

  it.each([
    ['broken JSON', '{"a":'],
    ['a body above 100 KB', JSON.stringify({ a: 'x'.repeat(101 * 1024) })],
  ])('rejects %s', async (_name, body) => {
    const res = await request(setup().app)
      .post('/v1/nothing')
      .set('Content-Type', 'application/json')
      .send(body);
    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error.code', 'VALIDATION_ERROR');
  });

  it('does not log headers, bodies or query strings', async () => {
    const { app, output } = setup();
    await request(app)
      .post('/v1/nothing?phone=9876543210')
      .set('Authorization', 'Bearer top-secret')
      .send({ code: '654321' });
    expect(output()).toContain('/v1/nothing');
    expect(output()).not.toMatch(/9876543210|top-secret|654321/);
  });
});

describe('link pages', () => {
  it.each(['invite', 'reset', 'verify'])(
    'serves the %s page without the database',
    async (kind) => {
      const res = await request(setup().app).get(`/open/${kind}`);
      expect(res.status).toBe(200);
      expect(res.text).toContain(`gharkhata://${kind}`);
      // The policy allows exactly the script of this page.
      const script = /<script>(.*)<\/script>/s.exec(res.text)![1]!;
      const hash = createHash('sha256').update(script).digest('base64');
      expect(res.headers['content-security-policy']).toContain(`script-src 'sha256-${hash}'`);
    },
  );
});

describe('error handler', () => {
  it('hides internal errors from the client and scrubs them in the log', async () => {
    const cause = new Error('private-value');
    const err = Object.assign(new Error('insert failed for +919876543210, a@b.com', { cause }), {
      code: '23505',
      detail: 'Key (username)=(private-value) already exists.',
    });
    const { app, output } = throwingApp(err);
    const res = await request(app).get('/');
    expect(res.status).toBe(500);
    expect(res.body).toHaveProperty('error.code', 'INTERNAL_ERROR');
    expect(res.text).not.toContain('insert');
    expect(output()).toContain('23505');
    expect(output()).not.toMatch(/9876543210|a@b\.com|private-value/);
  });

  it('sends Retry-After for rate limits', async () => {
    const res = await request(throwingApp(new AppError('RATE_LIMITED', 'Wait', 29.2)).app).get('/');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('30');
  });

  it('names the field of a validation error', async () => {
    const { error } = z.object({ amount: z.number() }).safeParse({});
    const res = await request(throwingApp(error).app).get('/');
    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error.message', expect.stringContaining('amount'));
  });
});

describe('logger', () => {
  it('redacts secret fields', () => {
    const { logger, output } = memoryLogger();
    logger.info({
      phone: 'p1',
      req: { headers: { authorization: 'a1' } },
      body: { password: 'c1' },
    });
    expect(output()).not.toMatch(/"(?:p1|a1|c1)"/);
  });
});

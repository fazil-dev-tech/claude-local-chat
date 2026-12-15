import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../server/src/app.js';
import { loadConfig } from '../../server/src/config.js';
import { redactSecrets } from '../../server/src/logger.js';

describe('server security, localhost enforcement, rate limit, and routes', () => {
  const disposables: Array<() => void> = [];

  afterEach(() => {
    while (disposables.length > 0) {
      disposables.pop()?.();
    }
  });

  it('redacts API secrets from arbitrary strings and logs', () => {
    const raw = 'Authorization: Bearer sk-proj-supersecret1234567890 x-api-key=ant-secret-9999';
    const safe = redactSecrets(raw, ['ant-secret-9999']);
    expect(safe).not.toContain('sk-proj-supersecret1234567890');
    expect(safe).not.toContain('ant-secret-9999');
    expect(safe).toContain('[REDACTED]');
  });

  it('rejects non-localhost Host and Origin headers and locks CORS to own origin', async () => {
    const config = loadConfig({ PORT: '3000', MOCK: '1', NODE_ENV: 'production' });
    const { app, rateLimiter } = createApp(config);
    disposables.push(() => rateLimiter.dispose());

    // Foreign Host rejected
    const badHost = await request(app).get('/api/health').set('Host', 'evil.com:3000');
    expect(badHost.status).toBe(403);

    // Foreign Origin rejected
    const badOrigin = await request(app)
      .get('/api/models')
      .set('Host', '127.0.0.1:3000')
      .set('Origin', 'https://attacker.example');
    expect(badOrigin.status).toBe(403);

    // Cross-site Sec-Fetch-Site rejected
    const crossSite = await request(app)
      .get('/api/models')
      .set('Host', '127.0.0.1:3000')
      .set('Sec-Fetch-Site', 'cross-site');
    expect(crossSite.status).toBe(403);

    // Own localhost origin allowed with exact CORS header and CSP
    const ok = await request(app)
      .get('/api/models')
      .set('Host', '127.0.0.1:3000')
      .set('Origin', 'http://127.0.0.1:3000');
    expect(ok.status).toBe(200);
    expect(ok.headers['access-control-allow-origin']).toBe('http://127.0.0.1:3000');
    expect(ok.headers['content-security-policy']).toContain("script-src 'self'");
    expect(ok.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(ok.headers['x-request-id']).toBeTruthy();

    // Sandboxed HTML artifact shell sets frame-ancestors 'self' + default-src 'none' while rejecting cross-site fetches
    const sandboxPage = await request(app)
      .get('/artifact-sandbox.html')
      .set('Host', '127.0.0.1:3000');
    expect([200, 404]).toContain(sandboxPage.status);
    if (sandboxPage.status === 200) {
      expect(sandboxPage.headers['content-security-policy']).toContain("default-src 'none'");
      expect(sandboxPage.headers['content-security-policy']).toContain("frame-ancestors 'self'");
    }

    // Vercel mode locks CORS to exact matching deployment origin and blocks foreign sites
    const vercelCfg = loadConfig({
      PORT: '3000',
      MOCK: '1',
      VERCEL: '1',
      VERCEL_URL: 'chat-prod.vercel.app',
    });
    const vercelApp = createApp(vercelCfg);
    disposables.push(() => vercelApp.rateLimiter.dispose());

    const vercelOk = await request(vercelApp.app)
      .get('/api/models')
      .set('Host', 'chat-prod.vercel.app')
      .set('Origin', 'https://chat-prod.vercel.app');
    expect(vercelOk.status).toBe(200);
    expect(vercelOk.headers['access-control-allow-origin']).toBe('https://chat-prod.vercel.app');

    const vercelForeignOrigin = await request(vercelApp.app)
      .get('/api/models')
      .set('Host', 'chat-prod.vercel.app')
      .set('Origin', 'https://other-site.vercel.app');
    expect(vercelForeignOrigin.status).toBe(403);
  });

  it('never leaks API keys in /api/models or /api/health', async () => {
    const secretA = 'sk-live-secret-alpha-987654';
    const secretB = 'sk-ant-live-beta-123456';
    const config = loadConfig({
      PORT: '3000',
      MOCK: '0',
      MODEL_A_API_KEY: secretA,
      MODEL_B_API_KEY: secretB,
    });
    const { app, rateLimiter } = createApp(config);
    disposables.push(() => rateLimiter.dispose());

    const modelsRes = await request(app).get('/api/models').set('Host', '127.0.0.1:3000');
    expect(modelsRes.status).toBe(200);
    expect(JSON.stringify(modelsRes.body)).not.toContain(secretA);
    expect(JSON.stringify(modelsRes.body)).not.toContain(secretB);

    const healthRes = await request(app).get('/api/health').set('Host', '127.0.0.1:3000');
    expect(healthRes.status).toBe(200);
    expect(JSON.stringify(healthRes.body)).not.toContain(secretA);
    expect(JSON.stringify(healthRes.body)).not.toContain(secretB);
  });

  it('validates /api/chat, streams mock SSE, generates fallback title, and enforces rate limit', async () => {
    const config = loadConfig({ PORT: '3000', MOCK: '1', RATE_LIMIT_RPM: '3' });
    const { app, rateLimiter } = createApp(config);
    disposables.push(() => rateLimiter.dispose());

    // Invalid schema -> 400
    const bad = await request(app)
      .post('/api/chat')
      .set('Host', '127.0.0.1:3000')
      .send({ modelId: 'model-a', messages: [] });
    expect(bad.status).toBe(400);

    // Valid SSE stream -> 200
    const chatRes = await request(app)
      .post('/api/chat')
      .set('Host', '127.0.0.1:3000')
      .send({
        modelId: 'model-a',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello mock' }] }],
      });
    expect(chatRes.status).toBe(200);
    expect(chatRes.headers['content-type']).toContain('text/event-stream');
    expect(chatRes.text).toContain('event: start');
    expect(chatRes.text).toContain('event: delta');
    expect(chatRes.text).toContain('event: done');

    // Title route -> 200
    const titleRes = await request(app)
      .post('/api/title')
      .set('Host', '127.0.0.1:3000')
      .send({ userText: 'Compare IndexedDB and localStorage performance' });
    expect(titleRes.status).toBe(200);
    expect(titleRes.body.title).toContain('Compare IndexedDB');

    // 4th request exceeds RATE_LIMIT_RPM=3 -> 429
    const limited = await request(app)
      .post('/api/title')
      .set('Host', '127.0.0.1:3000')
      .send({ userText: 'Rate limit hit' });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMIT');
  });
});

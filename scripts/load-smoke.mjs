import { createApp } from '../server/dist/app.js';
import { loadConfig } from '../server/dist/config.js';

const config = loadConfig({
  PORT: '3199',
  NODE_ENV: 'production',
  MOCK: '1',
  RATE_LIMIT_RPM: '500',
});

const { app, rateLimiter } = createApp(config);

const server = app.listen(config.port, '127.0.0.1', async () => {
  const baseUrl = `http://127.0.0.1:${config.port}`;
  const totalRequests = 24;
  const latencies = [];
  let failures = 0;
  const startedAt = performance.now();

  try {
    const tasks = Array.from({ length: totalRequests }, async (_, i) => {
      const t0 = performance.now();
      try {
        if (i % 3 === 0) {
          const r = await fetch(`${baseUrl}/api/models`);
          if (!r.ok) failures += 1;
        } else if (i % 3 === 1) {
          const r = await fetch(`${baseUrl}/api/title`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userText: `Load smoke test prompt ${i}` }),
          });
          if (!r.ok) failures += 1;
        } else {
          const r = await fetch(`${baseUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              modelId: 'model-a',
              mode: i % 2 === 0 ? 'single' : 'parallel',
              messages: [{ role: 'user', content: [{ type: 'text', text: `Load test #${i}` }] }],
            }),
          });
          const body = await r.text();
          if (!r.ok || !body.includes('event: done')) failures += 1;
        }
      } catch {
        failures += 1;
      } finally {
        latencies.push(performance.now() - t0);
      }
    });

    await Promise.all(tasks);
    const totalMs = performance.now() - startedAt;
    latencies.sort((a, b) => a - b);
    const p50 = latencies[Math.floor(latencies.length * 0.5)] ?? 0;
    const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;
    const rps = (totalRequests / (totalMs / 1000)).toFixed(2);

    console.log(
      JSON.stringify(
        {
          totalRequests,
          concurrency: totalRequests,
          failures,
          totalDurationMs: Math.round(totalMs),
          throughputReqPerSec: Number(rps),
          p50Ms: Math.round(p50),
          p95Ms: Math.round(p95),
        },
        null,
        2,
      ),
    );

    if (failures > 0) {
      process.exitCode = 1;
    }
  } finally {
    rateLimiter.dispose();
    server.close();
  }
});

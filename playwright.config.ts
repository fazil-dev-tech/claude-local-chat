import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 45000,
  expect: {
    timeout: 10000,
  },
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'on-first-retry',
    headless: true,
  },
  webServer: {
    command: 'node scripts/start.mjs',
    url: 'http://127.0.0.1:3100/api/health',
    reuseExistingServer: false,
    timeout: 120000,
    env: {
      PORT: '3100',
      NODE_ENV: 'production',
      MOCK: '1',
      RATE_LIMIT_RPM: '200',
    },
  },
});

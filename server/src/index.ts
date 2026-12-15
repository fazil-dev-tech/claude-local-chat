import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { log } from './logger.js';

const config = loadConfig();
const { app, registry, killSwitch, rateLimiter } = createApp(config);

function printStartupSummary(): void {
  const modeLabel = config.mockMode ? 'MOCK MODE (MOCK=1)' : config.nodeEnv.toUpperCase();
  log('info', `Starting local chat server in ${modeLabel} on http://127.0.0.1:${config.port}`);

  if (!config.envFileFound && !config.mockMode) {
    log(
      'warn',
      'No .env file found at project root. Copy .env.example to .env and add API keys, or run with MOCK=1.',
    );
  }

  for (const model of registry.listAll()) {
    if (model.enabled) {
      log(
        'info',
        `Model enabled: ${model.adapter.displayName} (${model.config.id}, format=${config.mockMode ? 'mock' : model.config.format}, images=${model.adapter.capabilities.images}, context=${model.adapter.capabilities.maxContextTokens})`,
      );
    } else {
      log(
        'warn',
        `Model disabled: ${model.adapter.displayName} (${model.config.id}) — ${model.disabledReason}`,
      );
    }
  }
}

const server = app.listen(config.port, '127.0.0.1', () => {
  printStartupSummary();
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `\n[ERROR] Port ${config.port} is already in use on 127.0.0.1.\n` +
        `Stop the other process or start with another port, e.g.:\n` +
        `  PORT=3001 npm start\n`,
    );
    rateLimiter.dispose();
    process.exit(1);
  }
  console.error('[ERROR] Server failed to start:', err.message);
  rateLimiter.dispose();
  process.exit(1);
});

const shutdown = (signal: string) => {
  log('info', `Received ${signal}; shutting down server gracefully...`);
  killSwitch.activate('Server shutting down');
  rateLimiter.dispose();
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

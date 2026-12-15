import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { KillSwitchManager } from './agents/budget.js';
import { KeyHealthRegistry } from './agents/keyRegistry.js';
import { REPO_ROOT, type AppConfig } from './config.js';
import { log, redactSecrets } from './logger.js';
import { createLocalhostOnlyMiddleware } from './middleware/localhostOnly.js';
import { createRateLimiter, type RateLimiter } from './middleware/rateLimit.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { createSecurityMiddleware } from './middleware/security.js';
import { ProviderRegistry } from './providers/index.js';
import { createAgentsRouter } from './routes/agents.js';
import { createChatRouter } from './routes/chat.js';
import { createHealthRouter } from './routes/health.js';
import { createModelsRouter } from './routes/models.js';
import { createTitleRouter } from './routes/title.js';

export interface AppInstance {
  app: express.Express;
  registry: ProviderRegistry;
  keyRegistry: KeyHealthRegistry;
  killSwitch: KillSwitchManager;
  rateLimiter: RateLimiter;
}

export function createApp(config: AppConfig): AppInstance {
  const app = express();
  if (config.isVercel) {
    app.set('trust proxy', 1);
  }
  const registry = new ProviderRegistry(config);
  const keyRegistry = new KeyHealthRegistry(config);
  const killSwitch = new KillSwitchManager();
  const rateLimiter = createRateLimiter({ maxPerMinute: config.rateLimitRpm });

  app.disable('x-powered-by');
  app.use(requestIdMiddleware);
  app.use(createSecurityMiddleware(config.isProduction));
  app.use(
    createLocalhostOnlyMiddleware({
      port: config.port,
      isProduction: config.isProduction,
      isVercel: config.isVercel,
      allowedHosts: config.allowedHosts,
    }),
  );

  app.use(express.json({ limit: '20mb' }));

  app.use('/api/health', createHealthRouter(config, registry));
  app.use('/api/models', createModelsRouter(config, registry));
  app.use('/api/agents', createAgentsRouter(config, keyRegistry, killSwitch));
  app.use('/api/chat', rateLimiter.middleware, createChatRouter(config, registry, keyRegistry, killSwitch));
  app.use('/api/title', rateLimiter.middleware, createTitleRouter(config, registry));

  // Unknown API routes return clean JSON 404
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: `Endpoint ${req.method} ${req.originalUrl} not found.`,
        requestId: req.requestId,
      },
    });
  });

  // In local production mode, serve built Vite frontend from web/dist on the same single port
  // (On Vercel, Edge CDN serves web/dist directly via vercel.json)
  const webDistDir = resolve(REPO_ROOT, 'web/dist');
  const indexHtmlPath = resolve(webDistDir, 'index.html');
  if (config.isProduction && !config.isVercel && existsSync(indexHtmlPath)) {
    // Allow isolated inline scripts exclusively inside the null-origin sandboxed artifact shell
    app.get('/artifact-sandbox.html', (_req, res, next) => {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-ancestors 'self';",
      );
      next();
    });
    app.use(express.static(webDistDir, { index: false }));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(indexHtmlPath);
    });
  }

  // Centralized error handler (e.g. 413 Payload Too Large, malformed JSON body)
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const reqId = req.requestId;
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : 500;
    const errType = (err as { type?: unknown })?.type;

    if (errType === 'entity.too.large' || status === 413) {
      res.status(413).json({
        error: {
          code: 'BAD_REQUEST',
          message: 'Request body exceeds the 20MB maximum limit.',
          requestId: reqId,
        },
      });
      return;
    }

    if (err instanceof SyntaxError && status === 400) {
      res.status(400).json({
        error: {
          code: 'BAD_REQUEST',
          message: 'Malformed JSON request body.',
          requestId: reqId,
        },
      });
      return;
    }

    const safeMessage = redactSecrets(
      err instanceof Error ? err.message : 'Internal server error',
    );
    log('error', 'Unhandled Express error', { requestId: reqId, err: safeMessage });
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: {
        code: 'UNKNOWN',
        message: status >= 500 ? 'Internal server error.' : safeMessage,
        requestId: reqId,
      },
    });
  });

  return { app, registry, keyRegistry, killSwitch, rateLimiter };
}

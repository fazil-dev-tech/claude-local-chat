import { Router } from 'express';
import type { AppConfig } from '../config.js';
import type { ProviderRegistry } from '../providers/index.js';

export function createHealthRouter(config: AppConfig, registry: ProviderRegistry): Router {
  const router = Router();
  const startedAt = Date.now();

  router.get('/', (_req, res) => {
    const models = registry.listAll().map((m) => ({
      id: m.config.id,
      displayName: m.adapter.displayName,
      enabled: m.enabled,
    }));
    res.json({
      status: 'ok',
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      mockMode: config.mockMode,
      envFileFound: config.envFileFound,
      models,
    });
  });

  return router;
}

import { Router } from 'express';
import type { AppConfig } from '../config.js';
import type { ProviderRegistry } from '../providers/index.js';

export function createModelsRouter(config: AppConfig, registry: ProviderRegistry): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({
      mockMode: config.mockMode,
      models: registry.listPublic(config.mockMode),
    });
  });

  return router;
}

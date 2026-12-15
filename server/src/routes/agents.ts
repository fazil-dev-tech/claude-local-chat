import { Router } from 'express';
import { z } from 'zod';
import type { KillSwitchManager } from '../agents/budget.js';
import { listPublicAgentInfos, loadAgentDefinitions } from '../agents/definitions.js';
import type { KeyHealthRegistry } from '../agents/keyRegistry.js';
import type { AppConfig } from '../config.js';
import { log } from '../logger.js';

const killSwitchBodySchema = z.object({
  active: z.boolean(),
  reason: z.string().max(200).optional(),
});

const resetHealthBodySchema = z.object({
  keyId: z.string().max(100).optional(),
});

export function createAgentsRouter(
  config: AppConfig,
  keyRegistry: KeyHealthRegistry,
  killSwitch: KillSwitchManager,
): Router {
  const router = Router();
  const definitions = loadAgentDefinitions(process.env.AGENT_DEFINITIONS_JSON);

  router.get('/', (_req, res) => {
    res.json({
      agents: listPublicAgentInfos(definitions),
      defaults: config.agentDefaults,
      killSwitch: killSwitch.getStatus(),
      keyHealth: keyRegistry.getSnapshot(),
    });
  });

  router.get('/health', (_req, res) => {
    res.json({
      keyPoolEnabled: keyRegistry.isKeyPoolEnabled(),
      killSwitch: killSwitch.getStatus(),
      keys: keyRegistry.getSnapshot(),
    });
  });

  router.post('/health/reset', (req, res) => {
    const parsed = resetHealthBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: { code: 'BAD_REQUEST', message: 'Invalid reset request.', requestId: req.requestId },
      });
      return;
    }

    if (parsed.data.keyId) {
      const ok = keyRegistry.resetKey(parsed.data.keyId);
      if (!ok) {
        res.status(404).json({
          error: { code: 'BAD_REQUEST', message: 'Unknown keyId.', requestId: req.requestId },
        });
        return;
      }
    } else {
      keyRegistry.resetAll();
    }

    log('info', 'Key health reset', { requestId: req.requestId, keyId: parsed.data.keyId ?? 'all' });
    res.json({ keys: keyRegistry.getSnapshot() });
  });

  router.post('/kill-switch', (req, res) => {
    const parsed = killSwitchBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: { code: 'BAD_REQUEST', message: 'Invalid kill-switch payload.', requestId: req.requestId },
      });
      return;
    }

    if (parsed.data.active) {
      const abortedRuns = killSwitch.activate(parsed.data.reason);
      log('warn', `Global Kill Switch ACTIVATED (aborted ${abortedRuns} active runs)`, {
        requestId: req.requestId,
      });
    } else {
      killSwitch.deactivate();
      log('info', 'Global Kill Switch deactivated', { requestId: req.requestId });
    }

    res.json({ killSwitch: killSwitch.getStatus() });
  });

  return router;
}

import { Router } from 'express';
import type { KillSwitchManager } from '../agents/budget.js';
import type { KeyHealthRegistry } from '../agents/keyRegistry.js';
import { orchestrateChatRun } from '../agents/orchestrator.js';
import type { AppConfig } from '../config.js';
import { validateChatPayload } from '../core/pipeline.js';
import { log, redactSecrets } from '../logger.js';
import type { ProviderRegistry } from '../providers/index.js';

export function createChatRouter(
  config: AppConfig,
  registry: ProviderRegistry,
  keyRegistry: KeyHealthRegistry,
  killSwitch: KillSwitchManager,
): Router {
  const router = Router();

  router.post('/', async (req, res) => {
    const requestId = req.requestId ?? 'unknown';
    const validation = validateChatPayload(req.body);
    if (!validation.ok) {
      res.status(400).json({
        error: {
          code: 'BAD_REQUEST',
          message: validation.message,
          details: validation.details,
          requestId,
        },
      });
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    let streamFinished = false;

    const writeSse = (event: string, data: unknown): void => {
      if (streamFinished || res.writableEnded || res.destroyed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const onDisconnect = () => {
      if (!streamFinished && !res.writableEnded && !abortController.signal.aborted) {
        log('info', 'Client disconnected mid-stream; aborting upstream request', { requestId });
        abortController.abort(new Error('Client disconnected'));
      }
    };

    res.on('close', onDisconnect);
    if (!config.isVercel) {
      req.socket?.on('close', onDisconnect);
    }

    const pingTimer = setInterval(() => {
      writeSse('ping', { ts: Date.now() });
    }, 15_000);
    pingTimer.unref();

    try {
      const events = orchestrateChatRun(
        {
          mode: validation.data.mode ?? 'single',
          depth: validation.data.depth ?? 'balanced',
          modelId: validation.data.modelId,
          messages: validation.data.messages,
          system: validation.data.system,
          temperature: validation.data.temperature,
          maxTokens: validation.data.maxTokens,
          budgetOverride: validation.data.budget,
          requestId,
          signal: abortController.signal,
        },
        {
          config,
          registry,
          keyRegistry,
          killSwitch,
        },
      );

      for await (const ev of events) {
        if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
          break;
        }

        if (ev.type === 'error') {
          writeSse('error', {
            ...ev,
            message: redactSecrets(ev.message),
          });
        } else {
          writeSse(ev.type, ev);
        }
      }
    } catch (err) {
      if (!abortController.signal.aborted) {
        const safeMsg = redactSecrets(
          err instanceof Error ? err.message : 'Unexpected server stream error',
        );
        log('error', 'Unhandled error during /api/chat stream', { requestId, err: safeMsg });
        writeSse('error', {
          type: 'error',
          code: 'UNKNOWN',
          message: safeMsg,
          retryable: true,
        });
        writeSse('done', { type: 'done', finishReason: 'error' });
      }
    } finally {
      streamFinished = true;
      clearInterval(pingTimer);
      res.off('close', onDisconnect);
      if (!config.isVercel) {
        req.socket?.off('close', onDisconnect);
      }
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    }
  });

  return router;
}

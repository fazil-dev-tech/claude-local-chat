import type { AppConfig } from '../config.js';
import { log } from '../logger.js';
import type { ErrorCode, ImageGenConfig } from '../providers/types.js';
import type { KeyHealthSnapshot, KeyHealthState } from './types.js';

interface InternalKeyEntry {
  keyId: string;
  modelId: string;
  displayName: string;
  kind: 'llm' | 'image';
  secret: string;
  enabled: boolean;
  state: KeyHealthState;
  totalRequests: number;
  totalErrors: number;
  recentOutcomes: boolean[]; // true = success, false = failure (rolling window of 20)
  consecutive5xx: number;
  cooldownUntil: number;
  lastErrorCode?: ErrorCode;
  lastUsedAt?: number;
}

const ROLLING_WINDOW_SIZE = 20;
const DEFAULT_COOLDOWN_MS = 15_000;
const DEAD_MIN_REQUESTS = 5;
const DEAD_ERROR_RATE_THRESHOLD = 0.8;

export interface AcquiredKey {
  keyId: string;
  secret: string;
}

export class KeyHealthRegistry {
  private readonly entriesByKeyId = new Map<string, InternalKeyEntry>();
  private readonly keysByModel = new Map<string, InternalKeyEntry[]>();
  private readonly imageGenEntries: Array<{ config: ImageGenConfig; keyEntry: InternalKeyEntry }> = [];
  private readonly rrCursors = new Map<string, number>();
  private readonly keyPoolEnabled: boolean;
  private readonly mockMode: boolean;

  constructor(config: AppConfig) {
    this.keyPoolEnabled = config.agentDefaults.keyPoolEnabled;
    this.mockMode = config.mockMode;

    for (const model of config.models) {
      const secrets =
        model.apiKeys && model.apiKeys.length > 0
          ? model.apiKeys
          : model.apiKey
            ? [model.apiKey]
            : [];

      const activeSecrets = this.keyPoolEnabled ? secrets : secrets.slice(0, 1);
      const list: InternalKeyEntry[] = [];

      if (activeSecrets.length === 0) {
        const placeholder: InternalKeyEntry = {
          keyId: `${model.id}#1`,
          modelId: model.id,
          displayName: model.displayName,
          kind: 'llm',
          secret: '',
          enabled: this.mockMode,
          state: 'healthy',
          totalRequests: 0,
          totalErrors: 0,
          recentOutcomes: [],
          consecutive5xx: 0,
          cooldownUntil: 0,
        };
        list.push(placeholder);
        this.entriesByKeyId.set(placeholder.keyId, placeholder);
      } else {
        activeSecrets.forEach((secret, idx) => {
          const entry: InternalKeyEntry = {
            keyId: `${model.id}#${idx + 1}`,
            modelId: model.id,
            displayName: model.displayName,
            kind: 'llm',
            secret,
            enabled: true,
            state: 'healthy',
            totalRequests: 0,
            totalErrors: 0,
            recentOutcomes: [],
            consecutive5xx: 0,
            cooldownUntil: 0,
          };
          list.push(entry);
          this.entriesByKeyId.set(entry.keyId, entry);
        });
      }

      this.keysByModel.set(model.id, list);
    }

    for (const img of config.imageGenModels) {
      const secret = img.apiKey?.trim() || '';
      const keyEntry: InternalKeyEntry = {
        keyId: `${img.id}#1`,
        modelId: img.id,
        displayName: img.displayName,
        kind: 'image',
        secret,
        enabled: this.mockMode || secret.length > 0,
        state: 'healthy',
        totalRequests: 0,
        totalErrors: 0,
        recentOutcomes: [],
        consecutive5xx: 0,
        cooldownUntil: 0,
      };
      this.entriesByKeyId.set(keyEntry.keyId, keyEntry);
      this.imageGenEntries.push({ config: img, keyEntry });
    }
  }

  private refreshEntryState(entry: InternalKeyEntry, now: number): void {
    if (entry.state === 'cooling-down' && entry.cooldownUntil <= now) {
      entry.state = 'healthy';
      entry.cooldownUntil = 0;
      entry.consecutive5xx = 0;
    }
  }

  private computeRollingErrorRate(entry: InternalKeyEntry): number {
    if (entry.recentOutcomes.length === 0) return 0;
    const failures = entry.recentOutcomes.filter((ok) => !ok).length;
    return Number((failures / entry.recentOutcomes.length).toFixed(3));
  }

  acquireKey(modelId: string, now = Date.now()): AcquiredKey | null {
    const candidates = this.keysByModel.get(modelId) ?? [];
    const enabled = candidates.filter((c) => c.enabled);
    if (enabled.length === 0) return null;

    for (const c of enabled) {
      this.refreshEntryState(c, now);
    }

    const healthy = enabled.filter((c) => c.state === 'healthy');
    const pool = healthy.length > 0 ? healthy : enabled.filter((c) => c.state !== 'dead');
    if (pool.length === 0) return null;

    const cursor = this.rrCursors.get(modelId) ?? 0;
    const chosen = pool[cursor % pool.length]!;
    if (this.keyPoolEnabled || pool.length > 1) {
      this.rrCursors.set(modelId, (cursor + 1) % pool.length);
    }
    chosen.lastUsedAt = now;

    return { keyId: chosen.keyId, secret: chosen.secret };
  }

  hasAvailableKey(modelId: string, now = Date.now()): boolean {
    const candidates = this.keysByModel.get(modelId) ?? [];
    for (const c of candidates) {
      if (!c.enabled) continue;
      this.refreshEntryState(c, now);
      if (c.state === 'healthy') return true;
    }
    return false;
  }

  acquireImageGenTarget(
    now = Date.now(),
  ): { config: ImageGenConfig; keyEntry: AcquiredKey } | null {
    const enabled = this.imageGenEntries.filter((e) => e.keyEntry.enabled);
    if (enabled.length === 0) return null;

    for (const item of enabled) {
      this.refreshEntryState(item.keyEntry, now);
    }

    const healthy = enabled.filter((e) => e.keyEntry.state === 'healthy');
    const pool = healthy.length > 0 ? healthy : enabled.filter((e) => e.keyEntry.state !== 'dead');
    if (pool.length === 0) return null;

    const cursor = this.rrCursors.get('__image_gen__') ?? 0;
    const chosen = pool[cursor % pool.length]!;
    this.rrCursors.set('__image_gen__', (cursor + 1) % pool.length);
    chosen.keyEntry.lastUsedAt = now;

    return {
      config: chosen.config,
      keyEntry: { keyId: chosen.keyEntry.keyId, secret: chosen.keyEntry.secret },
    };
  }

  recordSuccess(keyId: string): void {
    const entry = this.entriesByKeyId.get(keyId);
    if (!entry) return;
    entry.totalRequests += 1;
    entry.consecutive5xx = 0;
    entry.state = 'healthy';
    entry.cooldownUntil = 0;
    entry.recentOutcomes.push(true);
    if (entry.recentOutcomes.length > ROLLING_WINDOW_SIZE) {
      entry.recentOutcomes.shift();
    }
  }

  recordFailure(keyId: string, code: ErrorCode, retryAfterMs?: number, now = Date.now()): void {
    const entry = this.entriesByKeyId.get(keyId);
    if (!entry) return;
    entry.totalRequests += 1;
    entry.totalErrors += 1;
    entry.lastErrorCode = code;
    entry.recentOutcomes.push(false);
    if (entry.recentOutcomes.length > ROLLING_WINDOW_SIZE) {
      entry.recentOutcomes.shift();
    }

    if (code === 'AUTH') {
      entry.state = 'dead';
      entry.cooldownUntil = 0;
      log('warn', `Key ${keyId} marked DEAD due to authentication error (${code}).`);
      return;
    }

    if (code === 'RATE_LIMIT') {
      const waitMs = Math.max(2000, Math.min(retryAfterMs ?? DEFAULT_COOLDOWN_MS, 60_000));
      entry.state = 'cooling-down';
      entry.cooldownUntil = now + waitMs;
      log('warn', `Key ${keyId} cooling down for ${waitMs}ms after 429 RATE_LIMIT.`);
      return;
    }

    if (code === 'UPSTREAM_5XX' || code === 'TIMEOUT' || code === 'NETWORK') {
      entry.consecutive5xx += 1;
      const errRate = this.computeRollingErrorRate(entry);
      if (
        entry.recentOutcomes.length >= DEAD_MIN_REQUESTS &&
        errRate >= DEAD_ERROR_RATE_THRESHOLD
      ) {
        entry.state = 'dead';
        log('warn', `Key ${keyId} marked DEAD (rolling error rate ${errRate}).`);
      } else if (entry.consecutive5xx >= 2) {
        entry.state = 'cooling-down';
        entry.cooldownUntil = now + DEFAULT_COOLDOWN_MS;
        log('warn', `Key ${keyId} entered cooldown after ${entry.consecutive5xx} consecutive errors.`);
      }
    }
  }

  resetKey(keyId: string): boolean {
    const entry = this.entriesByKeyId.get(keyId);
    if (!entry) return false;
    entry.state = 'healthy';
    entry.cooldownUntil = 0;
    entry.consecutive5xx = 0;
    entry.recentOutcomes = [];
    entry.lastErrorCode = undefined;
    return true;
  }

  resetAll(): void {
    for (const entry of this.entriesByKeyId.values()) {
      entry.state = 'healthy';
      entry.cooldownUntil = 0;
      entry.consecutive5xx = 0;
      entry.recentOutcomes = [];
      entry.lastErrorCode = undefined;
    }
  }

  getSnapshot(now = Date.now()): KeyHealthSnapshot[] {
    const out: KeyHealthSnapshot[] = [];
    for (const entry of this.entriesByKeyId.values()) {
      this.refreshEntryState(entry, now);
      out.push({
        keyId: entry.keyId,
        modelId: entry.modelId,
        displayName: entry.displayName,
        kind: entry.kind,
        enabled: entry.enabled,
        state: entry.state,
        totalRequests: entry.totalRequests,
        totalErrors: entry.totalErrors,
        rollingErrorRate: this.computeRollingErrorRate(entry),
        cooldownRemainingMs:
          entry.state === 'cooling-down' ? Math.max(0, entry.cooldownUntil - now) : 0,
        ...(entry.lastErrorCode ? { lastErrorCode: entry.lastErrorCode } : {}),
        ...(entry.lastUsedAt ? { lastUsedAt: entry.lastUsedAt } : {}),
      });
    }
    return out;
  }

  isKeyPoolEnabled(): boolean {
    return this.keyPoolEnabled;
  }
}

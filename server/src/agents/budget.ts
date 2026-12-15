import type { BudgetSnapshot, RunBudgetConfig } from './types.js';

export class BudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BudgetExceededError';
  }
}

export class RunBudgetTracker {
  private readonly startedAt = Date.now();
  private callsUsed = 0;
  private inputTokensUsed = 0;
  private outputTokensUsed = 0;
  private loopIterations = 0;

  constructor(private readonly limits: RunBudgetConfig) {}

  getSnapshot(): BudgetSnapshot {
    return {
      callsUsed: this.callsUsed,
      maxAgentCalls: this.limits.maxAgentCalls,
      tokensUsed: this.inputTokensUsed + this.outputTokensUsed,
      inputTokensUsed: this.inputTokensUsed,
      outputTokensUsed: this.outputTokensUsed,
      maxTotalTokens: this.limits.maxTotalTokens,
      elapsedMs: Date.now() - this.startedAt,
      maxWallTimeMs: this.limits.maxWallTimeMs,
      loopIterations: this.loopIterations,
      maxLoopIterations: this.limits.maxLoopIterations,
    };
  }

  checkBeforeCall(): { ok: true } | { ok: false; reason: string } {
    const elapsed = Date.now() - this.startedAt;
    if (elapsed >= this.limits.maxWallTimeMs) {
      return {
        ok: false,
        reason: `Wall-time budget exhausted (${elapsed}ms >= ${this.limits.maxWallTimeMs}ms).`,
      };
    }
    if (this.callsUsed >= this.limits.maxAgentCalls) {
      return {
        ok: false,
        reason: `Agent call budget exhausted (${this.callsUsed}/${this.limits.maxAgentCalls} calls).`,
      };
    }
    const tokensUsed = this.inputTokensUsed + this.outputTokensUsed;
    if (tokensUsed >= this.limits.maxTotalTokens) {
      return {
        ok: false,
        reason: `Token budget exhausted (${tokensUsed.toLocaleString()}/${this.limits.maxTotalTokens.toLocaleString()} tokens).`,
      };
    }
    return { ok: true };
  }

  consumeCall(): void {
    this.callsUsed += 1;
  }

  addTokens(inputTokens = 0, outputTokens = 0): void {
    this.inputTokensUsed += Math.max(0, inputTokens);
    this.outputTokensUsed += Math.max(0, outputTokens);
  }

  incrementLoopIteration(): boolean {
    if (this.loopIterations >= this.limits.maxLoopIterations) {
      return false;
    }
    this.loopIterations += 1;
    return true;
  }

  getRemainingWallTimeMs(): number {
    return Math.max(0, this.limits.maxWallTimeMs - (Date.now() - this.startedAt));
  }
}

export class KillSwitchManager {
  private active = false;
  private reason = '';
  private readonly activeRuns = new Map<string, AbortController>();

  isActive(): boolean {
    return this.active;
  }

  getStatus(): { active: boolean; reason: string; activeRunCount: number } {
    return {
      active: this.active,
      reason: this.reason,
      activeRunCount: this.activeRuns.size,
    };
  }

  activate(reason = 'Emergency kill switch activated by user'): number {
    this.active = true;
    this.reason = reason;
    const count = this.activeRuns.size;
    for (const ctrl of this.activeRuns.values()) {
      if (!ctrl.signal.aborted) {
        ctrl.abort(new Error(reason));
      }
    }
    return count;
  }

  deactivate(): void {
    this.active = false;
    this.reason = '';
  }

  registerRun(runId: string, controller: AbortController): void {
    if (this.active) {
      controller.abort(new Error(this.reason || 'Kill switch active'));
      return;
    }
    this.activeRuns.set(runId, controller);
  }

  unregisterRun(runId: string): void {
    this.activeRuns.delete(runId);
  }
}

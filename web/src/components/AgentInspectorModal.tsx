import { useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  CheckCircle2,
  Cpu,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useChatStore } from '../store/chatStore';
import type { AgentRunTrace } from '../types/chat';

export function AgentInspectorModal() {
  const { inspectorOpen, setInspectorOpen, inspectedTrace } = useChatStore();

  useEffect(() => {
    if (!inspectorOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInspectorOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectorOpen, setInspectorOpen]);

  if (!inspectorOpen) return null;

  return (
    <AgentInspectorBody
      key={inspectedTrace?.runId ?? 'global'}
      inspectedTrace={inspectedTrace}
      onClose={() => setInspectorOpen(false)}
    />
  );
}

function AgentInspectorBody({
  inspectedTrace,
  onClose,
}: {
  inspectedTrace: AgentRunTrace | null;
  onClose: () => void;
}) {
  const {
    settings,
    keyHealth,
    killSwitch,
    agentsInfo,
    refreshAgentHealth,
    resetKeyHealth,
    toggleKillSwitch,
  } = useChatStore();

  const [tab, setTab] = useState<'trace' | 'keys' | 'agents'>(
    inspectedTrace ? 'trace' : 'keys',
  );

  useEffect(() => {
    void refreshAgentHealth();
  }, [refreshAgentHealth]);

  const activeTab = tab === 'trace' && !inspectedTrace ? 'keys' : tab;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="inspector-title"
        data-testid="agent-inspector-modal"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--accent)]" />
            <h2 id="inspector-title" className="text-sm font-semibold text-[var(--text-primary)]">
              Multi-Agent Orchestrator &amp; Key Health Inspector
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void toggleKillSwitch(!killSwitch.active)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                killSwitch.active
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'border border-red-500/40 bg-red-500/10 text-red-700 hover:bg-red-500/20 dark:text-red-300'
              }`}
            >
              <AlertOctagon className="h-3.5 w-3.5" />
              {killSwitch.active ? 'Kill Switch ACTIVE (Resume)' : 'Emergency Kill Switch'}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close inspector"
              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-main)] px-5 py-2 text-xs">
          <div className="flex items-center gap-1">
            {inspectedTrace && (
              <button
                type="button"
                onClick={() => setTab('trace')}
                className={`rounded-lg px-3 py-1.5 font-medium ${
                  activeTab === 'trace'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Run Trace
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('keys')}
              className={`rounded-lg px-3 py-1.5 font-medium ${
                activeTab === 'keys'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Key Pool Health ({keyHealth.filter((k) => k.enabled).length})
            </button>
            <button
              type="button"
              onClick={() => setTab('agents')}
              className={`rounded-lg px-3 py-1.5 font-medium ${
                activeTab === 'agents'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Agent Definitions ({agentsInfo.length})
            </button>
          </div>
          {settings.budgetOverrides && (
            <span className="hidden font-mono text-[10px] text-[var(--text-muted)] md:inline">
              Budget: {settings.budgetOverrides.maxAgentCalls} calls ·{' '}
              {(settings.budgetOverrides.maxTotalTokens / 1000).toFixed(0)}k tok ·{' '}
              {settings.budgetOverrides.maxConcurrency}x parallel
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-5 text-xs">
          {activeTab === 'trace' && inspectedTrace && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3 sm:grid-cols-4">
                <div>
                  <div className="text-[10px] uppercase text-[var(--text-muted)]">Run ID</div>
                  <div className="truncate font-mono font-medium">{inspectedTrace.runId}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-[var(--text-muted)]">Mode</div>
                  <div className="font-semibold capitalize">{inspectedTrace.mode}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-[var(--text-muted)]">Calls</div>
                  <div className="font-mono">
                    {inspectedTrace.budget
                      ? `${inspectedTrace.budget.callsUsed}/${inspectedTrace.budget.maxAgentCalls}`
                      : inspectedTrace.steps.length}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-[var(--text-muted)]">Total Tokens</div>
                  <div className="font-mono">
                    {inspectedTrace.budget
                      ? `${inspectedTrace.budget.tokensUsed.toLocaleString()}/${inspectedTrace.budget.maxTotalTokens.toLocaleString()}`
                      : '—'}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                {inspectedTrace.steps.map((step) => (
                  <div
                    key={step.nodeId}
                    className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold capitalize text-[var(--text-primary)]">
                          {step.agentId}
                        </span>
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">
                          node={step.nodeId}
                        </span>
                        {step.inputHash && (
                          <span className="font-mono text-[10px] text-[var(--text-muted)]">
                            hash={step.inputHash}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[10px]">
                        <span>{step.modelId}</span>
                        {step.keyId && <span>· {step.keyId}</span>}
                        {step.latencyMs !== undefined && <span>· {step.latencyMs}ms</span>}
                        {step.tokens !== undefined && <span>· {step.tokens} tok</span>}
                        <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 uppercase">
                          {step.status}
                        </span>
                      </div>
                    </div>

                    {step.error && (
                      <div className="rounded-lg bg-red-500/10 p-2 text-red-700 dark:text-red-300">
                        {step.error}
                      </div>
                    )}

                    {step.structuredOutput !== undefined && (
                      <pre className="max-h-48 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--code-bg)] p-2.5 font-mono text-[11px]">
                        {JSON.stringify(step.structuredOutput, null, 2)}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'keys' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[var(--text-secondary)]">
                  Live server-side key health states (raw secrets never leave the backend).
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void refreshAgentHealth()}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 hover:bg-[var(--bg-elevated)]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => void resetKeyHealth()}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 font-medium text-white hover:bg-[var(--accent-hover)]"
                  >
                    Reset All
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {keyHealth.map((k) => (
                  <div
                    key={k.keyId}
                    className="flex flex-col gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                        <KeyRound className="h-3.5 w-3.5 text-[var(--accent)]" />
                        <span>{k.displayName}</span>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          !k.enabled
                            ? 'bg-zinc-500/15 text-zinc-500'
                            : k.state === 'healthy'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : k.state === 'cooling-down'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-red-500/15 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {k.state === 'healthy' && k.enabled ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <ShieldAlert className="h-3 w-3" />
                        )}
                        {k.enabled ? k.state : 'disabled'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-[var(--text-muted)]">
                      <span>
                        {k.keyId} · {k.kind.toUpperCase()}
                      </span>
                      <span>
                        req={k.totalRequests} err={k.totalErrors} rate=
                        {Math.round(k.rollingErrorRate * 100)}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'agents' && (
            <div className="space-y-2.5">
              {agentsInfo.map((a) => (
                <div
                  key={a.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
                      <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" />
                      <span>{a.role}</span>
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        ({a.id})
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">
                      temp={a.temperature} · maxTok={a.maxTokens} ·{' '}
                      {a.critical ? 'critical' : 'optional'}
                    </span>
                  </div>
                  <p className="mt-1 text-[var(--text-secondary)]">{a.description}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
                    <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono">
                      models: {a.preferredModels.join(' → ')}
                    </span>
                    <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono">
                      tools: {a.allowedTools.length ? a.allowedTools.join(', ') : 'none'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

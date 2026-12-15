import { useState } from 'react';
import {
  Activity,
  Brain,
  Columns2,
  Download,
  Eye,
  FileText,
  Gauge,
  HelpCircle,
  PanelLeft,
  Settings,
  Sparkles,
  UserCheck,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import { useChatStore } from '../store/chatStore';
import type { OrchestrationMode, ThinkingDepth } from '../types/chat';

interface TopBarProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
}

const MODE_OPTIONS: Array<{
  value: OrchestrationMode;
  label: string;
  speed: string;
  summary: string;
}> = [
  {
    value: 'single',
    label: 'Quick Chat (Single)',
    speed: '~1-3s',
    summary: 'Streams directly from 1 selected model with zero orchestration overhead.',
  },
  {
    value: 'auto',
    label: 'Smart Auto (Adaptive)',
    speed: '~1-12s',
    summary: 'Uses Quick Chat for simple prompts and escalates complex builds/research automatically.',
  },
  {
    value: 'parallel',
    label: 'Parallel Team (DAG)',
    speed: '~5-16s',
    summary: 'Runs Researcher & Coder concurrently in a dependency graph, then synthesizes.',
  },
  {
    value: 'pipeline',
    label: 'Step-by-Step Pipeline',
    speed: '~8-20s',
    summary: 'Sequential Researcher -> Coder -> Independent Critic -> Final Synthesizer.',
  },
  {
    value: 'deep-research',
    label: 'Deep Research (Web)',
    speed: '~8-22s',
    summary: 'Parallel web search & URL fetching + fact audit + clickable cited report.',
  },
  {
    value: 'debate',
    label: 'Multi-Model Debate',
    speed: '~6-18s',
    summary: 'Different models propose independent answers and a Critic Judge merges the strongest.',
  },
  {
    value: 'writer-critic',
    label: 'Code & Review Loop',
    speed: '~8-24s',
    summary: 'Iterates code/draft -> adversarial review -> revision up to max loop iterations.',
  },
];

const DEPTH_OPTIONS: Array<{ value: ThinkingDepth; label: string; hint: string }> = [
  {
    value: 'fast',
    label: 'Fast',
    hint: 'No hidden thinking delay (~0.8-2s). Lean parallel steps.',
  },
  {
    value: 'balanced',
    label: 'Balanced',
    hint: 'Capped ~1k quick reasoning budget + fast multi-agent synthesis.',
  },
  {
    value: 'deep',
    label: 'Full Depth',
    hint: 'Maximum 16k reasoning budget + full planner, critic & multi-round loops.',
  },
];

export function TopBar({ sidebarOpen, onToggleSidebar, onOpenSettings }: TopBarProps) {
  const {
    models,
    modelsLoading,
    mockMode,
    keyHealth,
    killSwitch,
    settings,
    activePersona,
    activeConversation,
    isActiveStreaming,
    preferredModelId,
    setPreferredModelId,
    preferredMode,
    setPreferredMode,
    preferredDepth,
    setPreferredDepth,
    preferredCompareMode,
    togglePreferredCompareMode,
    setConversationModel,
    setConversationMode,
    setConversationDepth,
    toggleCompareMode,
    setActivePersona,
    exportAllChats,
    exportConversationMarkdown,
    setInspectorOpen,
  } = useChatStore();

  const [guideOpen, setGuideOpen] = useState(false);

  const enabledModels = models.filter((m) => m.enabled);
  const canCompare = enabledModels.length >= 2;
  const currentModelId =
    activeConversation?.selectedModelId ??
    preferredModelId ??
    enabledModels[0]?.id ??
    models[0]?.id ??
    'model-a';
  const currentModel = models.find((m) => m.id === currentModelId) ?? models[0];
  const compareMode = activeConversation ? activeConversation.compareMode : preferredCompareMode;
  const currentMode: OrchestrationMode = activeConversation
    ? (activeConversation.orchestrationMode ?? 'single')
    : preferredMode;
  const currentDepth: ThinkingDepth = activeConversation
    ? (activeConversation.thinkingDepth ?? 'balanced')
    : preferredDepth;

  const degradedKeys = keyHealth.filter((k) => k.enabled && k.state !== 'healthy').length;
  const activeModeMeta = MODE_OPTIONS.find((m) => m.value === currentMode) ?? MODE_OPTIONS[0]!;

  return (
    <>
    <header className="sticky top-0 z-20 flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-main)]/90 px-3 py-1.5 backdrop-blur-md sm:flex-nowrap sm:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
          className="shrink-0 rounded-lg p-2 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <PanelLeft className="h-4 w-4" />
        </button>

        {/* Task-based Model Selector */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          <div className="relative flex shrink-0 items-center">
            <Sparkles className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--accent)]" />
            <select
              aria-label="Select AI model"
              title={
                currentModel?.roleTag
                  ? `${currentModel.displayName} — ${currentModel.roleTag}`
                  : currentModel?.displayName
              }
              disabled={modelsLoading || isActiveStreaming || compareMode}
              value={currentModelId}
              onChange={(e) => {
                if (activeConversation) {
                  setConversationModel(activeConversation.id, e.target.value);
                } else {
                  setPreferredModelId(e.target.value);
                }
              }}
              className="max-w-[145px] appearance-none truncate rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-4 text-xs font-medium text-[var(--text-primary)] shadow-2xs transition hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:max-w-[195px] xl:max-w-[230px]"
            >
              {models.length === 0 ? (
                <option value="model-a">Loading models...</option>
              ) : (
                models.map((m) => (
                  <option
                    key={m.id}
                    value={m.id}
                    disabled={!m.enabled}
                    title={m.roleTag ? `${m.displayName} — ${m.roleTag}` : m.displayName}
                  >
                    {m.displayName}
                    {m.capabilities.images && !/\bvision\b/i.test(m.displayName) ? ' (Vision)' : ''}
                    {!m.enabled ? ' (Disabled)' : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Orchestration Mode Selector */}
          <div className="relative flex shrink-0 items-center">
            <Workflow className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--accent)]" />
            <select
              aria-label="Orchestration mode"
              title={activeModeMeta.summary}
              disabled={isActiveStreaming || compareMode}
              value={currentMode}
              onChange={(e) => {
                const mode = e.target.value as OrchestrationMode;
                if (activeConversation) {
                  setConversationMode(activeConversation.id, mode);
                } else {
                  setPreferredMode(mode);
                }
              }}
              className="max-w-[125px] appearance-none truncate rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-4 text-xs font-medium text-[var(--text-primary)] shadow-2xs transition hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:max-w-[155px]"
            >
              {MODE_OPTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          {/* Thinking / Depth Selector */}
          <div className="relative hidden shrink-0 items-center sm:flex">
            {currentDepth === 'fast' ? (
              <Zap className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-emerald-500" />
            ) : currentDepth === 'deep' ? (
              <Brain className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-purple-500" />
            ) : (
              <Gauge className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--accent)]" />
            )}
            <select
              aria-label="Reasoning depth"
              title={DEPTH_OPTIONS.find((d) => d.value === currentDepth)?.hint}
              disabled={isActiveStreaming}
              value={currentDepth}
              onChange={(e) => {
                const nextDepth = e.target.value as ThinkingDepth;
                if (activeConversation) {
                  setConversationDepth(activeConversation.id, nextDepth);
                } else {
                  setPreferredDepth(nextDepth);
                }
              }}
              className="appearance-none rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-4 text-xs font-medium text-[var(--text-primary)] shadow-2xs transition hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-60"
            >
              {DEPTH_OPTIONS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          {/* Persona Selector (extra-wide screens; always accessible in Settings & EmptyState) */}
          <div className="relative hidden shrink-0 items-center 2xl:flex">
            <UserCheck className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
            <select
              aria-label="Active persona"
              disabled={isActiveStreaming}
              value={activePersona?.id ?? settings.activePersonaId}
              onChange={(e) => void setActivePersona(e.target.value)}
              className="max-w-[140px] appearance-none truncate rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-4 text-xs font-medium text-[var(--text-primary)] shadow-2xs transition hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-60"
            >
              {settings.personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {currentModel && !compareMode && (currentModel.roleTag || currentMode === 'single') && (
            <div className="hidden min-w-0 shrink items-center gap-1 text-[11px] text-[var(--text-muted)] xl:flex">
              {currentModel.roleTag && (
                <span
                  title={`${currentModel.displayName}: ${currentModel.roleTag}`}
                  className="max-w-[190px] truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 2xl:max-w-[240px]"
                >
                  {currentModel.roleTag}
                </span>
              )}
              {currentMode === 'single' && (
                <>
                  <span className="hidden shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 2xl:inline-block">
                    {Math.round(currentModel.capabilities.maxContextTokens / 1000)}k ctx
                  </span>
                  {currentModel.capabilities.images && (
                    <span
                      className="hidden shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 2xl:inline-flex"
                      title="Supports image attachments"
                    >
                      <Eye className="h-3 w-3 text-[var(--accent)]" />
                      Vision
                    </span>
                  )}
                </>
              )}
            </div>
          )}

          {mockMode && (
            <span className="hidden shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] xl:inline-block">
              Mock
            </span>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => setGuideOpen(true)}
          title="Models, Modes & Depth Guide"
          aria-label="Modes and models guide"
          className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
        >
          <HelpCircle className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => setInspectorOpen(true)}
          aria-label="Open agent inspector"
          className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
            killSwitch.active
              ? 'border-red-500 bg-red-500/15 text-red-700 dark:text-red-300 animate-pulse'
              : degradedKeys > 0
                ? 'border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
          title="Agent Inspector, Key Pool Health & Global Kill Switch"
        >
          <Activity className="h-3.5 w-3.5" />
          <span className="hidden md:inline">
            {killSwitch.active ? 'Kill Switch ON' : `Agents (${enabledModels.length})`}
          </span>
        </button>

        <button
          type="button"
          disabled={!canCompare || isActiveStreaming || currentMode !== 'single'}
          onClick={() => {
            if (activeConversation) {
              toggleCompareMode(activeConversation.id);
            } else {
              togglePreferredCompareMode();
            }
          }}
          title={
            currentMode !== 'single'
              ? 'Compare mode applies when Orchestration mode is Quick Chat (Single)'
              : canCompare
                ? 'Toggle side-by-side comparison of two models'
                : 'Enable at least two models to compare'
          }
          aria-pressed={compareMode}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45 ${
            compareMode
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Columns2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Compare</span>
        </button>

        {activeConversation && (
          <button
            type="button"
            onClick={() => exportConversationMarkdown(activeConversation.id)}
            title="Export active conversation as Markdown (.md)"
            aria-label="Export active chat as Markdown"
            className="hidden rounded-lg p-2 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10 sm:inline-flex focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <FileText className="h-4 w-4" />
          </button>
        )}

        <button
          type="button"
          onClick={exportAllChats}
          title="Export all chats as JSON"
          aria-label="Export chats"
          className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <Download className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="Settings"
          aria-label="Open settings"
          className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>
    </header>

      {/* Mode, Model & Depth Quick Guide Modal (rendered outside <header> backdrop-blur containing block) */}
      {guideOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          onClick={() => setGuideOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Models, Modes, and Depth Guide"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Task-Based Models, Orchestration Modes &amp; Depth Guide
              </h2>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label="Close guide"
                className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
              <section className="space-y-2">
                <h3 className="font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Models by Task
                </h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {models.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold text-[var(--text-primary)]">
                        <span>{m.displayName}</span>
                        {m.capabilities.images && (
                          <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--accent)]">
                            Vision
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                        {m.roleTag || 'General assistant'} &middot;{' '}
                        {Math.round(m.capabilities.maxContextTokens / 1000)}k context
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Reasoning Depth (Speed vs Intelligence)
                </h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {DEPTH_OPTIONS.map((d) => (
                    <div
                      key={d.value}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3"
                    >
                      <div className="font-semibold text-[var(--text-primary)]">{d.label}</div>
                      <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{d.hint}</p>
                    </div>
                  ))}
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Orchestration Modes
                </h3>
                <div className="space-y-1.5">
                  {MODE_OPTIONS.map((item) => (
                    <div
                      key={item.value}
                      className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2"
                    >
                      <div>
                        <span className="font-semibold text-[var(--text-primary)]">{item.label}</span>
                        <p className="text-[11px] text-[var(--text-secondary)]">{item.summary}</p>
                      </div>
                      <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                        {item.speed}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

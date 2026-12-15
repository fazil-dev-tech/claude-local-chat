import {
  Activity,
  Columns2,
  Download,
  Eye,
  FileText,
  PanelLeft,
  Settings,
  Sparkles,
  UserCheck,
  Workflow,
} from 'lucide-react';
import { useChatStore } from '../store/chatStore';
import type { OrchestrationMode } from '../types/chat';

interface TopBarProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
}

const MODE_LABELS: Array<{ value: OrchestrationMode; label: string }> = [
  { value: 'single', label: 'Single' },
  { value: 'auto', label: 'Auto Router' },
  { value: 'deep-research', label: 'Deep Research' },
  { value: 'pipeline', label: 'Pipeline' },
  { value: 'parallel', label: 'Parallel DAG' },
  { value: 'debate', label: 'Debate' },
  { value: 'writer-critic', label: 'Writer-Critic' },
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
    preferredCompareMode,
    togglePreferredCompareMode,
    setConversationModel,
    setConversationMode,
    toggleCompareMode,
    setActivePersona,
    exportAllChats,
    exportConversationMarkdown,
    setInspectorOpen,
  } = useChatStore();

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

  const degradedKeys = keyHealth.filter((k) => k.enabled && k.state !== 'healthy').length;

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-main)]/90 px-3 backdrop-blur-md sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
          className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <PanelLeft className="h-4 w-4" />
        </button>

        {/* Model Selector */}
        <div className="flex items-center gap-2">
          <div className="relative flex items-center">
            <Sparkles className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--accent)]" />
            <select
              aria-label="Select AI model"
              disabled={modelsLoading || isActiveStreaming || compareMode || currentMode !== 'single'}
              value={currentModelId}
              onChange={(e) => {
                if (activeConversation) {
                  setConversationModel(activeConversation.id, e.target.value);
                } else {
                  setPreferredModelId(e.target.value);
                }
              }}
              className="max-w-[185px] appearance-none truncate rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-6 text-xs font-medium text-[var(--text-primary)] shadow-2xs transition hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 sm:max-w-[280px] sm:text-sm"
            >
              {models.length === 0 ? (
                <option value="model-a">Loading models...</option>
              ) : (
                models.map((m) => (
                  <option key={m.id} value={m.id} disabled={!m.enabled}>
                    {m.displayName}
                    {!m.enabled ? ' (Disabled)' : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Orchestration Mode Selector */}
          <div className="relative flex items-center">
            <Workflow className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--accent)]" />
            <select
              aria-label="Orchestration mode"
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
              className="appearance-none rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-6 text-xs font-medium text-[var(--text-primary)] shadow-2xs transition hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            >
              {MODE_LABELS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          {/* Persona Selector */}
          <div className="relative hidden items-center md:flex">
            <UserCheck className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
            <select
              aria-label="Active persona"
              disabled={isActiveStreaming}
              value={activePersona?.id ?? settings.activePersonaId}
              onChange={(e) => void setActivePersona(e.target.value)}
              className="max-w-[165px] appearance-none truncate rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-6 text-xs font-medium text-[var(--text-primary)] shadow-2xs transition hover:border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-60"
            >
              {settings.personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {currentModel && !compareMode && currentMode === 'single' && (
            <div className="hidden items-center gap-1.5 text-[11px] text-[var(--text-muted)] lg:flex">
              <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5">
                {Math.round(currentModel.capabilities.maxContextTokens / 1000)}k ctx
              </span>
              {currentModel.capabilities.images && (
                <span
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5"
                  title="Supports image attachments"
                >
                  <Eye className="h-3 w-3 text-[var(--accent)]" />
                  Vision
                </span>
              )}
            </div>
          )}

          {mockMode && (
            <span className="hidden rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)] md:inline-block">
              Mock
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5">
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
              ? 'Compare mode applies when Orchestration mode is Single'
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
  );
}

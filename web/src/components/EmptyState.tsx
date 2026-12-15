import { AlertTriangle, BookOpen, BrainCircuit, FolderKanban, Sparkles, UserCheck } from 'lucide-react';
import { STARTER_PROMPTS } from '../lib/constants';
import { useChatStore } from '../store/chatStore';
import type { PromptTemplate } from '../types/chat';

export function EmptyState() {
  const {
    models,
    modelsLoading,
    settings,
    activeProject,
    activePersona,
    sendMessage,
    requestComposerInsert,
  } = useChatStore();
  const enabledModels = models.filter((m) => m.enabled);
  const disabledModels = models.filter((m) => !m.enabled);
  const enabledMemories = settings.memoryEnabled
    ? settings.memories.filter((m) => m.enabled).length
    : 0;

  const handleUseTemplate = (tpl: PromptTemplate) => {
    if (tpl.prompt.includes('{{')) {
      requestComposerInsert(tpl.prompt, tpl.recommendedMode);
    } else if (enabledModels.length > 0) {
      void sendMessage(tpl.prompt);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-8">
      <div className="mb-6 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Sparkles className="h-6 w-6" />
        </div>
        <h1 className="font-[var(--font-serif)] text-2xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-3xl">
          How can I help you today?
        </h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          Multi-agent AI workspace with live Canvas, Deep Research, and browser-local storage.
        </p>

        {(activeProject || activePersona || enabledMemories > 0) && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-[11px]">
            {activePersona && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--text-secondary)]">
                <UserCheck className="h-3 w-3 text-[var(--accent)]" />
                <span>{activePersona.name}</span>
              </span>
            )}
            {activeProject && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-1 font-medium text-[var(--accent)]">
                <FolderKanban className="h-3 w-3" />
                <span>
                  {activeProject.name} ({activeProject.knowledgeDocs.length} docs)
                </span>
              </span>
            )}
            {enabledMemories > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--text-secondary)]">
                <BrainCircuit className="h-3 w-3 text-emerald-500" />
                <span>{enabledMemories} active memories</span>
              </span>
            )}
          </div>
        )}
      </div>

      {!modelsLoading && enabledModels.length === 0 && (
        <div
          role="alert"
          className="mb-6 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="space-y-1">
              <p className="font-semibold">No models are enabled yet</p>
              <p className="text-xs leading-relaxed opacity-90">
                Copy <code>.env.example</code> to <code>.env</code> and add at least one API key, or
                start the app with <code>MOCK=1</code> to test the full interface without keys.
              </p>
              {disabledModels.map((m) => (
                <p key={m.id} className="text-xs opacity-80">
                  • <strong>{m.displayName}</strong>: {m.disabledReason}
                </p>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {STARTER_PROMPTS.map((item) => (
          <button
            key={item.title}
            type="button"
            disabled={enabledModels.length === 0}
            onClick={() => void sendMessage(item.prompt)}
            className="group rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 text-left transition hover:border-[var(--accent)]/60 hover:bg-[var(--bg-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <div className="text-xs font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)]">
              {item.title}
            </div>
            <div className="mt-1 line-clamp-2 text-xs text-[var(--text-secondary)]">
              {item.prompt}
            </div>
          </button>
        ))}
      </div>

      {settings.promptTemplates.length > 0 && (
        <div className="mt-5">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            <BookOpen className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>Prompt Library Workflows (fills into composer)</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {settings.promptTemplates.slice(0, 6).map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                disabled={enabledModels.length === 0}
                onClick={() => handleUseTemplate(tpl)}
                title={tpl.description}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-secondary)] transition hover:border-[var(--accent)]/60 hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                <span className="font-medium text-[var(--text-primary)]">{tpl.title}</span>
                {tpl.recommendedMode && (
                  <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                    {tpl.recommendedMode}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

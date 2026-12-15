import { AlertTriangle, Sparkles } from 'lucide-react';
import { STARTER_PROMPTS } from '../lib/constants';
import { useChatStore } from '../store/chatStore';

export function EmptyState() {
  const { models, modelsLoading, sendMessage } = useChatStore();
  const enabledModels = models.filter((m) => m.enabled);
  const disabledModels = models.filter((m) => !m.enabled);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-12">
      <div className="mb-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Sparkles className="h-6 w-6" />
        </div>
        <h1 className="font-[var(--font-serif)] text-2xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-3xl">
          How can I help you today?
        </h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          Localhost-only dual-model workspace. Your conversations stay in your browser.
        </p>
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
    </div>
  );
}

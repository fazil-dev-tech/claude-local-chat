import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Download, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { DEFAULT_SYSTEM_PROMPT } from '../lib/constants';
import { useChatStore } from '../store/chatStore';
import type { AppSettings, ThemeMode } from '../types/chat';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function SettingsModal({ isOpen, onClose }: SettingsModalProps) {
  const { settings } = useChatStore();

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return <SettingsDialogBody key="open" initialSettings={settings} onClose={onClose} />;
}

function SettingsDialogBody({
  initialSettings,
  onClose,
}: {
  initialSettings: AppSettings;
  onClose: () => void;
}) {
  const {
    conversations,
    updateSettings,
    exportAllChats,
    importChatsFromJson,
    clearAllChats,
    pushToast,
  } = useChatStore();

  const [draft, setDraft] = useState<AppSettings>(initialSettings);
  const [confirmClear, setConfirmClear] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const sanitized: AppSettings = {
      systemPrompt: draft.systemPrompt.trim() || DEFAULT_SYSTEM_PROMPT,
      temperature: Math.min(2, Math.max(0, Number(draft.temperature) || 0)),
      maxTokens: Math.min(200000, Math.max(1, Math.floor(Number(draft.maxTokens) || 4096))),
      theme: draft.theme,
    };
    await updateSettings(sanitized);
    pushToast({ kind: 'success', message: 'Settings saved locally.' });
    onClose();
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const count = await importChatsFromJson(text);
      pushToast({
        kind: 'success',
        message: `Imported ${count} conversation(s) cleanly.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Import failed',
        message: err instanceof Error ? err.message : 'Invalid JSON backup file.',
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <h2 id="settings-title" className="text-base font-semibold text-[var(--text-primary)]">
            Settings &amp; Local Data
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-sm">
          {/* System Prompt */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="sys-prompt" className="font-medium text-[var(--text-primary)]">
                System Prompt
              </label>
              <button
                type="button"
                onClick={() => setDraft((d) => ({ ...d, systemPrompt: DEFAULT_SYSTEM_PROMPT }))}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
              >
                <RotateCcw className="h-3 w-3" />
                Reset to default
              </button>
            </div>
            <textarea
              id="sys-prompt"
              rows={5}
              value={draft.systemPrompt}
              onChange={(e) => setDraft((d) => ({ ...d, systemPrompt: e.target.value }))}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3 text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          {/* Temperature & Max Tokens */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="temp-range" className="mb-1.5 block font-medium text-[var(--text-primary)]">
                Temperature ({draft.temperature.toFixed(1)})
              </label>
              <input
                id="temp-range"
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={draft.temperature}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, temperature: Number.parseFloat(e.target.value) }))
                }
                className="w-full accent-[var(--accent)]"
              />
              <div className="mt-1 flex justify-between text-[11px] text-[var(--text-muted)]">
                <span>0.0 Precise</span>
                <span>1.0 Balanced</span>
                <span>2.0 Creative</span>
              </div>
            </div>

            <div>
              <label htmlFor="max-tokens" className="mb-1.5 block font-medium text-[var(--text-primary)]">
                Max Output Tokens
              </label>
              <input
                id="max-tokens"
                type="number"
                min={64}
                max={200000}
                step={64}
                value={draft.maxTokens}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    maxTokens: Number.parseInt(e.target.value || '4096', 10),
                  }))
                }
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          {/* Theme */}
          <div>
            <span className="mb-1.5 block font-medium text-[var(--text-primary)]">Appearance</span>
            <div className="grid grid-cols-3 gap-2">
              {(['system', 'light', 'dark'] as ThemeMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, theme: mode }))}
                  className={`rounded-xl border px-3 py-2 text-xs font-medium capitalize transition ${
                    draft.theme === mode
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          {/* Export / Import / Clear Data */}
          <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Browser Storage ({conversations.length} saved chat{conversations.length === 1 ? '' : 's'})
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={exportAllChats}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              >
                <Download className="h-3.5 w-3.5 text-[var(--accent)]" />
                Export JSON
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImportFile(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              >
                <Upload className="h-3.5 w-3.5 text-[var(--accent)]" />
                Import JSON
              </button>

              {!confirmClear ? (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-500/20 dark:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear all data
                </button>
              ) : (
                <div className="ml-auto flex items-center gap-2 rounded-xl border border-red-500/50 bg-red-500/15 px-3 py-1.5 text-xs">
                  <AlertTriangle className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                  <span className="font-medium text-red-800 dark:text-red-200">Delete all chats?</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await clearAllChats();
                      setConfirmClear(false);
                      pushToast({ kind: 'info', message: 'All local chats cleared.' });
                    }}
                    className="rounded-lg bg-red-600 px-2 py-1 font-semibold text-white hover:bg-red-700"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="rounded-lg px-2 py-1 text-[var(--text-secondary)] hover:underline"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              Save settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

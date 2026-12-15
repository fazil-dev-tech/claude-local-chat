import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, FileText, Paperclip, Square, X } from 'lucide-react';
import { formatBytes, processAttachedFile } from '../lib/attachments';
import { MAX_TEXT_CHARS } from '../lib/constants';
import { sanitizeFilename } from '../lib/sanitize';
import { estimateBranchTokens } from '../lib/tokens';
import { useChatStore } from '../store/chatStore';

export function Composer() {
  const {
    models,
    activeConversation,
    activeBranch,
    settings,
    isActiveStreaming,
    preferredModelId,
    preferredMode,
    killSwitch,
    draftAttachments,
    setDraftAttachments,
    updateDraft,
    sendMessage,
    stopStreaming,
    pushToast,
  } = useChatStore();

  const [localDraft, setLocalDraft] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isReadingFiles, setIsReadingFiles] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const convId = activeConversation?.id ?? null;
  const activeText = activeConversation ? activeConversation.draft : localDraft;

  const setText = (next: string) => {
    if (convId) {
      updateDraft(convId, next);
    } else {
      setLocalDraft(next);
    }
  };

  // Auto-resize textarea height cleanly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [activeText]);

  const currentModelId = activeConversation?.selectedModelId ?? preferredModelId;
  const activeModel = models.find((m) => m.id === currentModelId) ?? models[0];
  const currentMode = activeConversation ? (activeConversation.orchestrationMode ?? 'single') : preferredMode;
  const contextLimit = activeModel?.capabilities.maxContextTokens ?? 128_000;

  const estimatedTokens = useMemo(
    () =>
      estimateBranchTokens(activeBranch, settings.systemPrompt, activeText, draftAttachments),
    [activeBranch, settings.systemPrompt, activeText, draftAttachments],
  );
  const usagePct = Math.min(100, Math.round((estimatedTokens / contextLimit) * 100));

  const overCharLimit = activeText.length > MAX_TEXT_CHARS;
  const canSend =
    !isActiveStreaming &&
    !isReadingFiles &&
    !overCharLimit &&
    (activeText.trim().length > 0 || draftAttachments.length > 0);

  const handleFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;

    setIsReadingFiles(true);
    try {
      for (const file of list) {
        try {
          const processed = await processAttachedFile(file);
          if (processed.kind === 'image' && activeModel && !activeModel.capabilities.images) {
            pushToast({
              kind: 'warning',
              message: `${activeModel.displayName} does not support vision. Switch models before sending images.`,
            });
          }
          setDraftAttachments((prev) => [...prev, processed]);
        } catch (err) {
          pushToast({
            kind: 'error',
            title: 'Attachment error',
            message: err instanceof Error ? err.message : 'Failed to attach file.',
          });
        }
      }
    } finally {
      setIsReadingFiles(false);
    }
  };

  const handleSubmit = () => {
    if (!canSend) return;
    const textToSend = activeText;
    const attachmentsToSend = draftAttachments;
    if (!convId) {
      setLocalDraft('');
    }
    void sendMessage(textToSend, attachmentsToSend);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleFiles(imageFiles);
    }
  };

  return (
    <div className="shrink-0 border-t border-[var(--border-subtle)]/70 bg-[var(--bg-main)] px-3 pb-3 pt-2 sm:px-6 sm:pb-4">
      <div
        className={`relative mx-auto w-full max-w-[768px] rounded-2xl border bg-[var(--bg-surface)] shadow-sm transition ${
          isDragging
            ? 'border-[var(--accent)] ring-2 ring-[var(--accent-soft)]'
            : 'border-[var(--border-subtle)] focus-within:border-[var(--border-strong)]'
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setIsDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (e.dataTransfer?.files?.length) {
            void handleFiles(e.dataTransfer.files);
          }
        }}
      >
        {isDragging && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-sm font-medium text-[var(--accent)] backdrop-blur-[1px]">
            Drop images, PDFs, or text/code files to attach
          </div>
        )}

        {/* Attachment chips */}
        {draftAttachments.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-[var(--border-subtle)] px-3.5 pt-3 pb-2.5">
            {draftAttachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs"
              >
                {att.kind === 'image' && att.previewUrl ? (
                  <img
                    src={att.previewUrl}
                    alt={sanitizeFilename(att.name)}
                    className="h-7 w-7 rounded object-cover"
                  />
                ) : (
                  <FileText className="h-4 w-4 text-[var(--accent)]" />
                )}
                <div className="max-w-[160px]">
                  <div className="truncate font-medium text-[var(--text-primary)]">
                    {sanitizeFilename(att.name)}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    {formatBytes(att.sizeBytes)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setDraftAttachments((prev) => prev.filter((item) => item.id !== att.id))
                  }
                  aria-label={`Remove ${sanitizeFilename(att.name)}`}
                  className="rounded-md p-0.5 text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Textarea */}
        <textarea
          ref={textareaRef}
          dir="auto"
          rows={1}
          disabled={isActiveStreaming}
          value={activeText}
          onChange={(e) => setText(e.target.value)}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder={
            isActiveStreaming
              ? 'Streaming response… Press Esc or click Stop to interrupt.'
              : 'Message the assistant… (Enter to send, Shift+Enter for newline)'
          }
          aria-label="Message input"
          className="max-h-[220px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[0.95rem] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
        />

        {/* Bottom toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5 pt-1">
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              accept="image/png,image/jpeg,image/webp,image/gif,.pdf,.txt,.md,.markdown,.json,.csv,.tsv,.yaml,.yml,.toml,.xml,.html,.htm,.css,.js,.mjs,.cjs,.jsx,.ts,.tsx,.py,.rb,.go,.rs,.java,.c,.h,.cpp,.hpp,.cs,.php,.sh,.sql,.log,.svg"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleFiles(e.target.files);
                }
                e.target.value = '';
              }}
            />

            <button
              type="button"
              disabled={isActiveStreaming || isReadingFiles}
              onClick={() => fileInputRef.current?.click()}
              title="Attach image, PDF, or text/code file"
              aria-label="Attach files"
              className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-40"
            >
              <Paperclip className="h-4 w-4" />
              <span className="hidden sm:inline">
                {isReadingFiles ? 'Reading…' : 'Attach'}
              </span>
            </button>

            {/* Context usage meter */}
            <div
              className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]"
              title={`Estimated context usage: ${estimatedTokens.toLocaleString()} / ${contextLimit.toLocaleString()} tokens (${usagePct}%)`}
            >
              <div className="h-1.5 w-14 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                <div
                  className={`h-full transition-all ${
                    usagePct > 90
                      ? 'bg-red-500'
                      : usagePct > 75
                        ? 'bg-amber-500'
                        : 'bg-[var(--accent)]'
                  }`}
                  style={{ width: `${Math.max(2, usagePct)}%` }}
                />
              </div>
              <span className="tabular-nums">
                ~{estimatedTokens >= 1000 ? `${(estimatedTokens / 1000).toFixed(1)}k` : estimatedTokens}
                /{Math.round(contextLimit / 1000)}k
              </span>
            </div>

            {currentMode !== 'single' && (
              <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--accent)]">
                {currentMode}
              </span>
            )}

            {killSwitch.active && (
              <span className="rounded-md bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold text-red-700 dark:text-red-300">
                Kill Switch Active
              </span>
            )}

            {activeText.length > 10_000 && (
              <span
                className={`font-mono text-[11px] ${
                  overCharLimit ? 'font-semibold text-red-600 dark:text-red-400' : 'text-[var(--text-muted)]'
                }`}
              >
                {activeText.length.toLocaleString()} / {MAX_TEXT_CHARS.toLocaleString()} chars
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {isActiveStreaming ? (
              <button
                type="button"
                onClick={() => stopStreaming()}
                aria-label="Stop response"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--text-primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--bg-main)] shadow-xs transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!canSend}
                onClick={handleSubmit}
                aria-label="Send message"
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent)] text-white shadow-xs transition hover:bg-[var(--accent-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {overCharLimit && (
        <p className="mx-auto mt-1.5 max-w-[768px] text-center text-xs text-red-600 dark:text-red-400">
          Message exceeds the {MAX_TEXT_CHARS.toLocaleString()}-character limit per text part. Split
          or shorten your input before sending.
        </p>
      )}
    </div>
  );
}

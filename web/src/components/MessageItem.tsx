import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileText,
  Info,
  PanelRightOpen,
  Pencil,
  RotateCcw,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from 'lucide-react';
import { formatBytes } from '../lib/attachments';
import { ROOT_PARENT_KEY } from '../lib/constants';
import { extractLargeArtifact } from '../lib/markdownStreaming';
import { sanitizeFilename } from '../lib/sanitize';
import { useChatStore } from '../store/chatStore';
import type { ActiveBranchNode, StoredMessage } from '../types/chat';
import { MarkdownRenderer } from './MarkdownRenderer';
import { AgentTimeline, ReasoningDisclosure } from './AgentTimeline';

interface MessageItemProps {
  conversationId: string;
  node: ActiveBranchNode;
  overrideMessage?: StoredMessage;
  isCompareCard?: boolean;
  isSelectedCompare?: boolean;
  onSelectCompare?: () => void;
}

export function MessageItem({
  conversationId,
  node,
  overrideMessage,
  isCompareCard = false,
  isSelectedCompare = false,
  onSelectCompare,
}: MessageItemProps) {
  const message = overrideMessage ?? node.message;
  const {
    isActiveStreaming,
    switchBranch,
    regenerateAssistant,
    continueAssistant,
    editUserMessage,
    setMessageFeedback,
    setActiveArtifact,
    activeArtifact,
    setInspectedTrace,
    setInspectorOpen,
  } = useChatStore();

  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(message.text);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; name: string } | null>(null);
  const [speaking, setSpeaking] = useState(false);

  const isStreaming = message.status === 'streaming';
  const parentKey = message.parentId ?? ROOT_PARENT_KEY;

  const artifact = useMemo(() => {
    if (message.role !== 'assistant' || isStreaming) return null;
    return extractLargeArtifact(message.text, message.id, message.agentTrace);
  }, [message.agentTrace, message.id, message.role, message.text, isStreaming]);

  const toggleSpeak = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(message.text.slice(0, 6000));
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSaveEdit = () => {
    setIsEditing(false);
    if (editValue.trim() !== message.text.trim() || editValue.trim().length > 0) {
      void editUserMessage(conversationId, message.id, editValue);
    }
  };

  const showBranchSwitcher = !isCompareCard && node.siblings.length > 1;

  if (message.role === 'user') {
    return (
      <div className="group flex flex-col items-end gap-1.5" data-testid="user-message">
        <div className="max-w-[88%] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-user-bubble)] px-4 py-3 text-[var(--text-primary)] shadow-2xs sm:max-w-[82%]">
          {/* Attached files & images */}
          {message.attachments && message.attachments.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-2">
              {message.attachments.map((att) =>
                att.kind === 'image' && att.previewUrl ? (
                  <button
                    key={att.id}
                    type="button"
                    onClick={() =>
                      setLightboxImage({
                        src: att.previewUrl!,
                        name: sanitizeFilename(att.name),
                      })
                    }
                    className="group/img relative overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-left"
                    title="Click to zoom image"
                  >
                    <img
                      src={att.previewUrl}
                      alt={sanitizeFilename(att.name)}
                      className="max-h-44 max-w-[220px] object-contain"
                    />
                    <span className="absolute right-1.5 top-1.5 rounded bg-black/55 p-1 text-white opacity-0 transition group-hover/img:opacity-100">
                      <ZoomIn className="h-3 w-3" />
                    </span>
                    <div className="truncate px-2 py-1 text-[10px] text-[var(--text-muted)]">
                      {sanitizeFilename(att.name)}
                    </div>
                  </button>
                ) : (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)]"
                  >
                    <FileText className="h-3.5 w-3.5 text-[var(--accent)]" />
                    <span className="max-w-[180px] truncate font-medium">
                      {sanitizeFilename(att.name)}
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)]">
                      ({formatBytes(att.sizeBytes)})
                    </span>
                  </div>
                ),
              )}
            </div>
          )}

          {isEditing ? (
            <div className="min-w-[260px] space-y-2 sm:min-w-[420px]">
              <textarea
                autoFocus
                dir="auto"
                rows={3}
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    handleSaveEdit();
                  }
                  if (e.key === 'Escape') {
                    setIsEditing(false);
                    setEditValue(message.text);
                  }
                }}
                aria-label="Edit message"
                className="w-full resize-y rounded-xl border border-[var(--accent)] bg-[var(--bg-surface)] p-2.5 text-sm text-[var(--text-primary)] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false);
                    setEditValue(message.text);
                  }}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!editValue.trim() && !(message.attachments?.length)}
                  onClick={handleSaveEdit}
                  className="rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  Save &amp; Resend
                </button>
              </div>
            </div>
          ) : (
            message.text && (
              <div
                dir="auto"
                className="whitespace-pre-wrap text-[0.95rem] leading-relaxed [overflow-wrap:anywhere]"
              >
                {message.text}
              </div>
            )
          )}
        </div>

        {/* User actions + branch switcher */}
        {!isEditing && (
          <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
            {showBranchSwitcher && (
              <div className="mr-1 inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1 py-0.5 text-[11px] text-[var(--text-secondary)]">
                <button
                  type="button"
                  disabled={node.siblingIndex <= 0 || isActiveStreaming}
                  onClick={() =>
                    switchBranch(
                      conversationId,
                      parentKey,
                      node.siblings[node.siblingIndex - 1]!.id,
                    )
                  }
                  aria-label="Previous edited version"
                  className="rounded p-0.5 hover:bg-black/5 disabled:opacity-35"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1 font-mono">
                  {node.siblingIndex + 1}/{node.siblings.length}
                </span>
                <button
                  type="button"
                  disabled={node.siblingIndex >= node.siblings.length - 1 || isActiveStreaming}
                  onClick={() =>
                    switchBranch(
                      conversationId,
                      parentKey,
                      node.siblings[node.siblingIndex + 1]!.id,
                    )
                  }
                  aria-label="Next edited version"
                  className="rounded p-0.5 hover:bg-black/5 disabled:opacity-35"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copy message"
              className="rounded-md p-1 hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              disabled={isActiveStreaming}
              onClick={() => {
                setEditValue(message.text);
                setIsEditing(true);
              }}
              aria-label="Edit message"
              className="rounded-md p-1 hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10 disabled:opacity-40"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    );
  }

  // Assistant Message
  const showContinue =
    !isStreaming &&
    (message.finishReason === 'length' ||
      message.status === 'stopped' ||
      message.status === 'interrupted');

  return (
    <article
      data-testid="assistant-message"
      className={`group flex flex-col gap-2 ${
        isCompareCard
          ? `rounded-2xl border p-4 ${
              isSelectedCompare
                ? 'border-[var(--accent)] bg-[var(--bg-surface)] shadow-xs'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
            }`
          : ''
      }`}
    >
      {/* Assistant Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            {message.modelDisplayName || message.modelId || 'Assistant'}
          </span>
          {message.status === 'streaming' && (
            <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
              Streaming
            </span>
          )}
          {message.status === 'stopped' && (
            <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
              Stopped
            </span>
          )}
          {message.status === 'interrupted' && (
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
              Interrupted
            </span>
          )}
        </div>

        {isCompareCard && onSelectCompare && !isStreaming && (
          <button
            type="button"
            onClick={onSelectCompare}
            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
              isSelectedCompare
                ? 'bg-[var(--accent)] text-white'
                : 'border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {isSelectedCompare ? 'Selected branch' : 'Continue with this'}
          </button>
        )}
      </div>

      {/* Notices (context trimming / image fallback) */}
      {message.notices && message.notices.length > 0 && (
        <div className="space-y-1">
          {message.notices.map((notice, idx) => (
            <div
              key={idx}
              className="flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs text-sky-900 dark:text-sky-200"
            >
              <Info className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
              <span>{notice}</span>
            </div>
          ))}
        </div>
      )}

      {/* Multi-Agent Orchestration Timeline */}
      {message.agentTrace && (
        <AgentTimeline
          trace={message.agentTrace}
          isStreaming={isStreaming}
          onInspect={(trace) => {
            setInspectedTrace(trace);
            setInspectorOpen(true);
          }}
          onOpenArtifact={setActiveArtifact}
        />
      )}

      {/* Optional Thinking / Reasoning Content */}
      {message.reasoningText && <ReasoningDisclosure text={message.reasoningText} />}

      {/* Markdown Body */}
      {message.text.trim().length > 0 && (
        <MarkdownRenderer
          content={message.text}
          isStreaming={isStreaming}
          onOpenArtifact={setActiveArtifact}
        />
      )}

      {/* Loading dots before first token */}
      {isStreaming && message.text.length === 0 && (
        <div className="flex items-center gap-1.5 py-2 text-xs text-[var(--text-muted)]">
          <span className="h-2 w-2 animate-bounce rounded-full bg-[var(--accent)] [animation-delay:-0.3s]" />
          <span className="h-2 w-2 animate-bounce rounded-full bg-[var(--accent)] [animation-delay:-0.15s]" />
          <span className="h-2 w-2 animate-bounce rounded-full bg-[var(--accent)]" />
          <span className="ml-1">Thinking…</span>
        </div>
      )}

      {/* Empty model response state */}
      {message.status === 'empty' && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
          <span>No response returned by the model.</span>
          <button
            type="button"
            disabled={isActiveStreaming}
            onClick={() => void regenerateAssistant(conversationId, message.id)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-2.5 py-1 font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" />
            Retry
          </button>
        </div>
      )}

      {/* Artifact preview pill */}
      {artifact && (
        <div>
          <button
            type="button"
            onClick={() =>
              setActiveArtifact(activeArtifact?.id === artifact.id ? null : artifact)
            }
            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium shadow-2xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              activeArtifact?.id === artifact.id
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]'
            }`}
          >
            <PanelRightOpen className="h-4 w-4 text-[var(--accent)]" />
            <span>
              {activeArtifact?.id === artifact.id
                ? `Viewing ${artifact.title} in side panel`
                : `Open ${artifact.title} in side panel`}
            </span>
          </button>
        </div>
      )}

      {/* Error / Interrupted Banner */}
      {message.error && (
        <div
          role="alert"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            message.status === 'interrupted'
              ? 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
              : 'border-red-500/40 bg-red-500/10 text-red-900 dark:text-red-200'
          }`}
        >
          <div className="flex items-start gap-2">
            {message.status === 'interrupted' ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
            )}
            <div>
              <span className="font-semibold">
                {message.status === 'interrupted' ? 'Response interrupted: ' : `${message.error.code}: `}
              </span>
              <span>{message.error.message}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {(message.error.retryable || message.status === 'interrupted') && (
              <button
                type="button"
                disabled={isActiveStreaming}
                onClick={() => void regenerateAssistant(conversationId, message.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-current/25 bg-[var(--bg-surface)] px-2.5 py-1 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3" />
                Retry
              </button>
            )}
            {message.status === 'interrupted' && message.text.trim().length > 0 && (
              <button
                type="button"
                disabled={isActiveStreaming}
                onClick={() => void continueAssistant(conversationId, message.id)}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <span>Continue</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Action Footer */}
      {!isStreaming && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs text-[var(--text-muted)]">
          <div className="flex flex-wrap items-center gap-1">
            {showBranchSwitcher && (
              <div className="mr-1 inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1 py-0.5 text-[11px] text-[var(--text-secondary)]">
                <button
                  type="button"
                  disabled={node.siblingIndex <= 0 || isActiveStreaming}
                  onClick={() =>
                    switchBranch(
                      conversationId,
                      parentKey,
                      node.siblings[node.siblingIndex - 1]!.id,
                    )
                  }
                  aria-label="Previous response version"
                  className="rounded p-0.5 hover:bg-black/5 disabled:opacity-35"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1 font-mono">
                  {node.siblingIndex + 1}/{node.siblings.length}
                </span>
                <button
                  type="button"
                  disabled={node.siblingIndex >= node.siblings.length - 1 || isActiveStreaming}
                  onClick={() =>
                    switchBranch(
                      conversationId,
                      parentKey,
                      node.siblings[node.siblingIndex + 1]!.id,
                    )
                  }
                  aria-label="Next response version"
                  className="rounded p-0.5 hover:bg-black/5 disabled:opacity-35"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {message.text.trim().length > 0 && (
              <button
                type="button"
                onClick={handleCopy}
                title="Copy response"
                aria-label="Copy response"
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            )}

            <button
              type="button"
              disabled={isActiveStreaming}
              onClick={() => void regenerateAssistant(conversationId, message.id)}
              title="Regenerate response"
              aria-label="Regenerate response"
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10 disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>

            {showContinue && !message.error && (
              <button
                type="button"
                disabled={isActiveStreaming}
                onClick={() => void continueAssistant(conversationId, message.id)}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40"
              >
                <span>Continue</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setMessageFeedback(
                  conversationId,
                  message.id,
                  message.feedback === 'up' ? null : 'up',
                )
              }
              title="Good response (saved locally)"
              aria-label="Thumbs up"
              aria-pressed={message.feedback === 'up'}
              className={`rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/10 ${
                message.feedback === 'up' ? 'text-emerald-600 dark:text-emerald-400' : ''
              }`}
            >
              <ThumbsUp className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() =>
                setMessageFeedback(
                  conversationId,
                  message.id,
                  message.feedback === 'down' ? null : 'down',
                )
              }
              title="Poor response (saved locally)"
              aria-label="Thumbs down"
              aria-pressed={message.feedback === 'down'}
              className={`rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/10 ${
                message.feedback === 'down' ? 'text-red-600 dark:text-red-400' : ''
              }`}
            >
              <ThumbsDown className="h-3.5 w-3.5" />
            </button>

            {message.text.trim().length > 0 && typeof window !== 'undefined' && 'speechSynthesis' in window && (
              <button
                type="button"
                onClick={toggleSpeak}
                title={speaking ? 'Stop reading aloud' : 'Read response aloud'}
                aria-label={speaking ? 'Stop reading aloud' : 'Read response aloud'}
                className={`rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/10 ${
                  speaking ? 'text-[var(--accent)]' : ''
                }`}
              >
                {speaking ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>

          {message.usage &&
            (message.usage.inputTokens !== undefined ||
              message.usage.outputTokens !== undefined) && (
              <div className="tabular-nums text-[11px] text-[var(--text-muted)]">
                {message.usage.inputTokens !== undefined
                  ? `${message.usage.inputTokens.toLocaleString()} in`
                  : ''}
                {message.usage.inputTokens !== undefined &&
                message.usage.outputTokens !== undefined
                  ? ' · '
                  : ''}
                {message.usage.outputTokens !== undefined
                  ? `${message.usage.outputTokens.toLocaleString()} out tokens`
                  : ''}
              </div>
            )}
        </div>
      )}

      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Image preview: ${lightboxImage.name}`}
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
        >
          <div className="mb-2 flex w-full max-w-4xl items-center justify-between text-xs text-white">
            <span className="truncate font-medium">{lightboxImage.name}</span>
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              aria-label="Close image preview"
              className="rounded-lg bg-white/15 p-1.5 hover:bg-white/25"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <img
            src={lightboxImage.src}
            alt={lightboxImage.name}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] max-w-full rounded-xl object-contain shadow-2xl"
          />
        </div>
      )}
    </article>
  );
}

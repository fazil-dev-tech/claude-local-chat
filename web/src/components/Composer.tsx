import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  AtSign,
  BookOpen,
  FileText,
  Mic,
  MicOff,
  Paperclip,
  Slash,
  Square,
  X,
} from 'lucide-react';
import { formatBytes, processAttachedFileList } from '../lib/attachments';
import { MAX_TEXT_CHARS } from '../lib/constants';
import { sanitizeFilename } from '../lib/sanitize';
import { estimateBranchTokens } from '../lib/tokens';
import { useChatStore } from '../store/chatStore';
import type { OrchestrationMode, ThinkingDepth } from '../types/chat';

interface SlashCommandItem {
  command: string;
  label: string;
  description: string;
  action: 'mode' | 'depth' | 'new' | 'compare' | 'compact' | 'export' | 'template';
  mode?: OrchestrationMode;
  depth?: ThinkingDepth;
  templateText?: string;
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  { command: '/fast', label: 'Depth: Fast (Instant)', description: 'Skip hidden thinking for ~0.8-2s replies', action: 'depth', depth: 'fast' },
  { command: '/balanced', label: 'Depth: Balanced (Default)', description: 'Capped ~1k thinking budget + crisp speed', action: 'depth', depth: 'balanced' },
  { command: '/deep', label: 'Depth: Full Depth (16k)', description: 'Max reasoning budget + full multi-agent depth', action: 'depth', depth: 'deep' },
  { command: '/single', label: 'Mode: Quick Chat (Single)', description: 'Direct fast stream from selected model', action: 'mode', mode: 'single' },
  { command: '/auto', label: 'Mode: Auto Router', description: 'Automatically route simple vs multi-agent tasks', action: 'mode', mode: 'auto' },
  { command: '/research', label: 'Mode: Deep Research', description: 'Web search + multi-source synthesis & citations', action: 'mode', mode: 'deep-research' },
  { command: '/pipeline', label: 'Mode: Pipeline', description: 'Researcher -> Coder -> Critic -> Synthesizer', action: 'mode', mode: 'pipeline' },
  { command: '/parallel', label: 'Mode: Parallel DAG', description: 'Concurrent specialized agents merged by Synthesizer', action: 'mode', mode: 'parallel' },
  { command: '/debate', label: 'Mode: Debate', description: 'Cross-model comparison + judge resolution', action: 'mode', mode: 'debate' },
  { command: '/critic', label: 'Mode: Writer-Critic', description: 'Iterative code/draft review refinement loop', action: 'mode', mode: 'writer-critic' },
  { command: '/plan', label: 'Template: Architecture Plan', description: 'Switch to Auto Router & insert planning prompt', action: 'template', mode: 'auto', templateText: 'Design a complete architecture and phased implementation plan for ' },
  { command: '/build', label: 'Template: Build Full-Stack', description: 'Switch to Writer-Critic & insert multi-file build prompt', action: 'template', mode: 'writer-critic', templateText: 'Build complete, tested multi-file code with strict types for ' },
  { command: '/review', label: 'Template: Security & Code Review', description: 'Switch to Debate & insert adversarial review prompt', action: 'template', mode: 'debate', templateText: 'Perform an adversarial security and reliability review of ' },
  { command: '/debug', label: 'Template: Root-Cause Debug', description: 'Switch to Pipeline & insert debugging workflow', action: 'template', mode: 'pipeline', templateText: 'Investigate the root cause, minimal fix, and regression tests for ' },
  { command: '/compare', label: 'Toggle Compare Mode', description: 'Run prompt across 2 models side-by-side', action: 'compare' },
  { command: '/new', label: 'New Chat', description: 'Start a fresh conversation', action: 'new' },
  { command: '/compact', label: 'Compact Conversation', description: 'Condense chat history into a clean continuation context', action: 'compact' },
  { command: '/export', label: 'Export Chat (.md)', description: 'Download the active conversation as Markdown', action: 'export' },
];

interface MentionItem {
  id: string;
  token: string;
  description: string;
  insertText: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  readonly results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstanceLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function Composer() {
  const {
    models,
    activeConversation,
    activeBranch,
    activeProject,
    settings,
    unassignedDraft,
    setUnassignedDraft,
    composerFocusTick,
    isActiveStreaming,
    preferredModelId,
    preferredMode,
    preferredDepth,
    killSwitch,
    draftAttachments,
    setDraftAttachments,
    updateDraft,
    setConversationMode,
    setPreferredMode,
    setConversationDepth,
    setPreferredDepth,
    toggleCompareMode,
    togglePreferredCompareMode,
    createNewChat,
    compactActiveConversation,
    exportConversationMarkdown,
    sendMessage,
    stopStreaming,
    pushToast,
  } = useChatStore();

  const [isDragging, setIsDragging] = useState(false);
  const [isReadingFiles, setIsReadingFiles] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const [dismissedPopupFor, setDismissedPopupFor] = useState<string>('');
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [isDictating, setIsDictating] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);

  const convId = activeConversation?.id ?? null;
  const activeText = activeConversation ? activeConversation.draft : unassignedDraft;
  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);

  const setText = (next: string) => {
    setDismissedPopupFor('');
    if (convId) {
      updateDraft(convId, next);
    } else {
      setUnassignedDraft(next);
    }
  };

  const applyMode = (mode: OrchestrationMode) => {
    if (convId) {
      setConversationMode(convId, mode);
    } else {
      setPreferredMode(mode);
    }
  };

  // Focus textarea when a prompt template is inserted from Prompt Library
  useEffect(() => {
    if (composerFocusTick === 0) return;
    const timer = setTimeout(() => {
      textareaRef.current?.focus();
    }, 20);
    return () => clearTimeout(timer);
  }, [composerFocusTick]);

  // Auto-resize textarea height cleanly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [activeText]);

  // Stop speech dictation on unmount
  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, []);

  const currentModelId = activeConversation?.selectedModelId ?? preferredModelId;
  const activeModel = models.find((m) => m.id === currentModelId) ?? models[0];
  const currentMode = activeConversation ? (activeConversation.orchestrationMode ?? 'single') : preferredMode;
  const currentDepth: ThinkingDepth = activeConversation
    ? (activeConversation.thinkingDepth ?? 'balanced')
    : preferredDepth;
  const contextLimit = activeModel?.capabilities.maxContextTokens ?? 128_000;

  const applyDepth = (depth: ThinkingDepth) => {
    if (convId) {
      setConversationDepth(convId, depth);
    } else {
      setPreferredDepth(depth);
    }
  };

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

  // Slash command matching when typing `/...` without spaces/newlines
  const slashQuery = useMemo(() => {
    if (!activeText.startsWith('/') || /\s/.test(activeText) || dismissedPopupFor === activeText) {
      return null;
    }
    return activeText.toLowerCase();
  }, [activeText, dismissedPopupFor]);

  const filteredSlashCommands = useMemo(() => {
    if (!slashQuery) return [];
    return SLASH_COMMANDS.filter(
      (item) =>
        item.command.startsWith(slashQuery) ||
        item.label.toLowerCase().includes(slashQuery.slice(1)),
    );
  }, [slashQuery]);

  // @ Context mention matching when typing trailing `@word`
  const mentionMatch = useMemo(() => {
    if (slashQuery || dismissedPopupFor === activeText) return null;
    const m = /(?:^|\s)@([a-zA-Z0-9._-]*)$/.exec(activeText);
    return m ? m[1]!.toLowerCase() : null;
  }, [activeText, dismissedPopupFor, slashQuery]);

  const mentionOptions = useMemo<MentionItem[]>(() => {
    if (mentionMatch === null) return [];
    const base: MentionItem[] = [
      {
        id: 'web',
        token: '@web',
        description: 'Verify current facts using web search & fetch tools',
        insertText: '[Use web_search to verify facts and cite sources] ',
      },
      {
        id: 'canvas',
        token: '@canvas',
        description: 'Deliver interactive React JSX / HTML / Mermaid artifact',
        insertText: '[Provide a clean interactive artifact block for Canvas preview] ',
      },
      {
        id: 'files',
        token: '@multifile',
        description: 'Structure answer as complete multi-file deliverables with path headers',
        insertText: '[Structure complete solution as separate labeled files] ',
      },
      ...(activeProject?.knowledgeDocs.map((doc) => ({
        id: doc.id,
        token: `@doc:${doc.name}`,
        description: `Reference project knowledge doc "${doc.name}"`,
        insertText: `[Reference "${doc.name}" from project knowledge] `,
      })) ?? []),
    ];
    return base.filter(
      (opt) =>
        opt.token.toLowerCase().includes(`@${mentionMatch}`) ||
        opt.description.toLowerCase().includes(mentionMatch),
    );
  }, [activeProject?.knowledgeDocs, mentionMatch]);

  const executeSlashCommand = (item: SlashCommandItem) => {
    if (item.action === 'mode' && item.mode) {
      applyMode(item.mode);
      setText('');
      pushToast({ kind: 'info', message: `Mode switched to ${item.label.replace('Mode: ', '')}.` });
    } else if (item.action === 'depth' && item.depth) {
      applyDepth(item.depth);
      setText('');
      pushToast({ kind: 'info', message: `Reasoning depth set to ${item.depth}.` });
    } else if (item.action === 'template') {
      if (item.mode) applyMode(item.mode);
      setText(item.templateText ?? '');
    } else if (item.action === 'compare') {
      if (convId) {
        toggleCompareMode(convId);
      } else {
        togglePreferredCompareMode();
      }
      setText('');
    } else if (item.action === 'new') {
      createNewChat();
      setText('');
    } else if (item.action === 'compact') {
      compactActiveConversation();
      setText('');
    } else if (item.action === 'export') {
      exportConversationMarkdown();
      setText('');
    }
    setSlashIndex(0);
    setTimeout(() => textareaRef.current?.focus(), 10);
  };

  const applyMention = (item: MentionItem) => {
    const replaced = activeText.replace(/(^|\s)@[a-zA-Z0-9._-]*$/, `$1${item.insertText}`);
    setText(replaced);
    setTimeout(() => textareaRef.current?.focus(), 10);
  };

  const handleToggleDictation = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    if (isDictating) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop errors
      }
      setIsDictating(false);
      return;
    }

    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = navigator.language || 'en-US';
      rec.onresult = (ev) => {
        const chunks: string[] = [];
        for (let i = 0; i < ev.results.length; i++) {
          const res = ev.results[i];
          if (res?.isFinal && res[0]?.transcript) {
            chunks.push(res[0].transcript.trim());
          }
        }
        if (chunks.length > 0) {
          const addition = chunks.join(' ');
          const cur = activeText.trim();
          setText(cur ? `${cur} ${addition}` : addition);
        }
      };
      rec.onerror = () => setIsDictating(false);
      rec.onend = () => setIsDictating(false);
      recognitionRef.current = rec;
      rec.start();
      setIsDictating(true);
    } catch {
      setIsDictating(false);
      pushToast({ kind: 'warning', message: 'Microphone dictation is unavailable or blocked.' });
    }
  };

  const handleFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;

    setIsReadingFiles(true);
    try {
      for (const file of list) {
        try {
          const processedList = await processAttachedFileList(file);
          for (const processed of processedList) {
            if (processed.kind === 'image' && activeModel && !activeModel.capabilities.images) {
              pushToast({
                kind: 'warning',
                message: `${activeModel.displayName} does not support vision. Switch models before sending images.`,
              });
            }
          }
          setDraftAttachments((prev) => [...prev, ...processedList]);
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
    // Allow direct Enter on an exact single-word slash command
    if (filteredSlashCommands.length > 0 && activeText.startsWith('/')) {
      const exact = filteredSlashCommands.find((c) => c.command === activeText.trim().toLowerCase());
      if (exact) {
        executeSlashCommand(exact);
        return;
      }
    }
    if (!canSend) return;
    const textToSend = activeText;
    const attachmentsToSend = draftAttachments;
    if (!convId) {
      setUnassignedDraft('');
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

  const safeSlashIndex =
    filteredSlashCommands.length > 0 ? slashIndex % filteredSlashCommands.length : 0;

  return (
    <div className="shrink-0 border-t border-[var(--border-subtle)]/60 bg-[var(--bg-glass-bar)] px-3 pb-3 pt-2 backdrop-blur-md sm:px-6 sm:pb-4">
      <div
        className={`glass-surface relative mx-auto w-full max-w-[768px] rounded-2xl border transition ${
          isDragging
            ? 'border-[var(--accent)] ring-2 ring-[var(--accent-soft)]'
            : 'border-[var(--border-subtle)] focus-within:border-[var(--border-strong)] focus-within:ring-2 focus-within:ring-[var(--accent-soft)]'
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
        {/* Slash Commands Floating Menu */}
        {filteredSlashCommands.length > 0 && (
          <div
            role="listbox"
            aria-label="Slash commands"
            data-testid="slash-command-menu"
            className="glass-popover absolute bottom-full left-0 right-0 z-20 mb-2 max-h-64 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] p-1.5 shadow-xl"
          >
            <div className="flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              <Slash className="h-3 w-3 text-[var(--accent)]" />
              <span>Commands (Enter / Tab or click)</span>
            </div>
            {filteredSlashCommands.map((cmd, idx) => (
              <button
                key={cmd.command}
                type="button"
                role="option"
                aria-selected={idx === safeSlashIndex}
                onClick={() => executeSlashCommand(cmd)}
                className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-xs transition ${
                  idx === safeSlashIndex
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold">{cmd.command}</span>
                  <span className="font-medium">{cmd.label}</span>
                </div>
                <span className="hidden truncate text-[11px] text-[var(--text-muted)] sm:inline">
                  {cmd.description}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* @ Mention Floating Menu */}
        {mentionOptions.length > 0 && (
          <div
            role="listbox"
            aria-label="Context mentions"
            data-testid="mention-menu"
            className="glass-popover absolute bottom-full left-0 right-0 z-20 mb-2 max-h-52 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] p-1.5 shadow-xl"
          >
            <div className="flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              <AtSign className="h-3 w-3 text-[var(--accent)]" />
              <span>Context Mentions</span>
            </div>
            {mentionOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => applyMention(opt)}
                className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              >
                <span className="font-mono font-semibold text-[var(--accent)]">{opt.token}</span>
                <span className="truncate text-[11px] text-[var(--text-secondary)]">
                  {opt.description}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Prompt Library Quick Popover */}
        {showTemplatePicker && (
          <div className="glass-popover absolute bottom-full left-0 right-0 z-20 mb-2 max-h-60 overflow-y-auto rounded-2xl border border-[var(--border-subtle)] p-2 shadow-xl">
            <div className="mb-1 flex items-center justify-between px-2 text-[11px] font-semibold text-[var(--text-secondary)]">
              <span>Prompt Library</span>
              <button
                type="button"
                onClick={() => setShowTemplatePicker(false)}
                className="rounded p-0.5 hover:bg-black/10"
                aria-label="Close prompt library"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-1">
              {settings.promptTemplates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    if (tpl.recommendedMode) applyMode(tpl.recommendedMode);
                    setText(tpl.prompt);
                    setShowTemplatePicker(false);
                    setTimeout(() => textareaRef.current?.focus(), 10);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs hover:bg-[var(--bg-elevated)]"
                >
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">{tpl.title}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">{tpl.description}</div>
                  </div>
                  {tpl.recommendedMode && (
                    <span className="shrink-0 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                      {tpl.recommendedMode}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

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
            if (filteredSlashCommands.length > 0) {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSlashIndex((i) => (i + 1) % filteredSlashCommands.length);
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSlashIndex(
                  (i) => (i - 1 + filteredSlashCommands.length) % filteredSlashCommands.length,
                );
                return;
              }
              if (e.key === 'Tab') {
                e.preventDefault();
                executeSlashCommand(filteredSlashCommands[safeSlashIndex]!);
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                executeSlashCommand(filteredSlashCommands[safeSlashIndex]!);
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setDismissedPopupFor(activeText);
                return;
              }
            }
            if (mentionOptions.length > 0 && e.key === 'Escape') {
              e.preventDefault();
              setDismissedPopupFor(activeText);
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder={
            isActiveStreaming
              ? 'Streaming response… Press Esc or click Stop to interrupt.'
              : 'Message the assistant… (/ for commands, @ for context, Shift+Enter for newline)'
          }
          aria-label="Message input"
          className="max-h-[220px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[0.95rem] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
        />

        {/* Bottom toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5 pt-1">
          <div className="flex items-center gap-1.5">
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

            <button
              type="button"
              disabled={isActiveStreaming}
              onClick={() => setShowTemplatePicker((s) => !s)}
              title="Insert from Prompt Library"
              aria-label="Prompt library"
              className="inline-flex items-center gap-1 rounded-xl px-2 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10 disabled:opacity-40"
            >
              <BookOpen className="h-3.5 w-3.5" />
            </button>

            {speechSupported && (
              <button
                type="button"
                disabled={isActiveStreaming}
                onClick={handleToggleDictation}
                title={isDictating ? 'Stop voice input' : 'Voice dictation'}
                aria-label={isDictating ? 'Stop voice dictation' : 'Start voice dictation'}
                className={`inline-flex items-center gap-1 rounded-xl px-2 py-1.5 text-xs font-medium transition ${
                  isDictating
                    ? 'bg-red-500/15 text-red-600 dark:text-red-400 animate-pulse'
                    : 'text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10'
                }`}
              >
                {isDictating ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              </button>
            )}

            {/* Context usage meter */}
            <div
              className="ml-1 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]"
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

            <button
              type="button"
              disabled={isActiveStreaming}
              onClick={() => {
                const order: ThinkingDepth[] = ['fast', 'balanced', 'deep'];
                const next = order[(order.indexOf(currentDepth) + 1) % order.length]!;
                applyDepth(next);
              }}
              title="Click to cycle speed/depth: Fast -> Balanced -> Full Depth"
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
            >
              {currentDepth === 'fast' ? 'Fast' : currentDepth === 'deep' ? 'Full Depth' : 'Balanced'}
            </button>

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

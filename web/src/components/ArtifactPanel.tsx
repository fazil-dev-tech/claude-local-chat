import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileCode2,
  GitCompare,
  Pencil,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { computeUnifiedDiff } from '../lib/diff';
import { buildJsxSandboxDocument, loadSandboxReactRuntime } from '../lib/jsxSandbox';
import { renderMermaidToSafeSvg } from '../lib/mermaidRender';
import { buildSandboxedHtmlDocument, buildSandboxedSvgDocument, sanitizeFilename } from '../lib/sanitize';
import { triggerProjectZipDownload } from '../lib/zipExport';
import { useChatStore } from '../store/chatStore';
import type { ArtifactPreview, ArtifactProjectFile } from '../types/chat';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ArtifactPanelProps {
  artifact: ArtifactPreview | null;
  onClose: () => void;
}

type CanvasTab = 'preview' | 'code' | 'edit' | 'diff';

function normalizeFileLanguage(file: ArtifactProjectFile): string {
  const lowerLang = file.language.toLowerCase();
  if (lowerLang === 'htm') return 'html';
  if (lowerLang === 'md') return 'markdown';
  if (lowerLang === 'mmd') return 'mermaid';
  const ext = file.path.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'svg') return 'svg';
  if (ext === 'mmd' || ext === 'mermaid') return 'mermaid';
  if (ext === 'jsx') return 'jsx';
  if (ext === 'tsx') return 'tsx';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  return lowerLang;
}

function ArtifactPanelBody({
  artifact,
  onClose,
}: {
  artifact: ArtifactPreview;
  onClose: () => void;
}) {
  const { sendMessage, isActiveStreaming, models } = useChatStore();
  const enabledModelsCount = models.filter((m) => m.enabled).length;

  const initialFiles = useMemo<ArtifactProjectFile[]>(() => {
    if (artifact.files && artifact.files.length > 0) {
      return artifact.files;
    }
    const ext =
      artifact.language === 'markdown'
        ? 'md'
        : artifact.language === 'mermaid'
          ? 'mmd'
          : artifact.language === 'multi'
            ? 'txt'
            : artifact.language;
    return [
      {
        path: `artifact.${ext}`,
        language: artifact.language,
        code: artifact.code,
      },
    ];
  }, [artifact]);

  const defaultFilePath =
    artifact.activeFilePath && initialFiles.some((f) => f.path === artifact.activeFilePath)
      ? artifact.activeFilePath
      : initialFiles[0]!.path;

  const [filesState, setFilesState] = useState<ArtifactProjectFile[]>(initialFiles);
  const [activePath, setActivePath] = useState<string>(defaultFilePath);
  const activeFile = filesState.find((f) => f.path === activePath) ?? filesState[0]!;
  const effectiveLang = normalizeFileLanguage(activeFile);
  const canRenderPreview = ['html', 'svg', 'markdown', 'mermaid', 'jsx', 'tsx'].includes(effectiveLang);

  const [tab, setTab] = useState<CanvasTab>(() => (canRenderPreview ? 'preview' : 'code'));
  const [editorText, setEditorText] = useState<string>(activeFile.code);
  const [versionCount, setVersionCount] = useState<number>(1);
  const [aiRevisionPrompt, setAiRevisionPrompt] = useState('');

  const [copied, setCopied] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [mermaidResult, setMermaidResult] = useState<{
    key: string;
    svg: string | null;
    error: string | null;
  } | null>(null);
  const [reactRuntime, setReactRuntime] = useState<string | null>(null);

  const mermaidRequestKey =
    effectiveLang === 'mermaid' ? `${activeFile.path}:${activeFile.code}:${reloadNonce}` : '';
  const mermaidSvg =
    mermaidRequestKey && mermaidResult?.key === mermaidRequestKey ? mermaidResult.svg : null;
  const mermaidError =
    mermaidRequestKey && mermaidResult?.key === mermaidRequestKey ? mermaidResult.error : null;

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const iframeLoadedRef = useRef<boolean>(false);
  const renderedRenderKeyRef = useRef<string>('');

  const originalFile = initialFiles.find((f) => f.path === activeFile.path) ?? activeFile;

  // Switch active file cleanly
  const handleSelectFile = (nextPath: string) => {
    const nextFile = filesState.find((f) => f.path === nextPath);
    if (!nextFile) return;
    setActivePath(nextPath);
    setEditorText(nextFile.code);
    setRuntimeError(null);
    const nextLang = normalizeFileLanguage(nextFile);
    if (!['html', 'svg', 'markdown', 'mermaid', 'jsx', 'tsx'].includes(nextLang) && tab === 'preview') {
      setTab('code');
    } else if (['html', 'svg', 'markdown', 'mermaid', 'jsx', 'tsx'].includes(nextLang) && tab === 'code') {
      setTab('preview');
    }
  };

  // Load React 19 browser runtime lazily when rendering JSX/TSX
  useEffect(() => {
    if (effectiveLang !== 'jsx' && effectiveLang !== 'tsx') return;
    let active = true;
    loadSandboxReactRuntime()
      .then((code) => {
        if (active) setReactRuntime(code);
      })
      .catch((err) => {
        if (active) {
          setRuntimeError(err instanceof Error ? err.message : 'Failed to load React sandbox runtime.');
        }
      });
    return () => {
      active = false;
    };
  }, [effectiveLang]);

  // Render Mermaid diagram to sanitized SVG when active
  useEffect(() => {
    if (!mermaidRequestKey) return;
    let active = true;
    const isDark = document.documentElement.classList.contains('dark');
    renderMermaidToSafeSvg(activeFile.code, isDark).then((res) => {
      if (!active) return;
      if ('svg' in res) {
        setMermaidResult({ key: mermaidRequestKey, svg: res.svg, error: null });
      } else {
        setMermaidResult({ key: mermaidRequestKey, svg: null, error: res.error });
      }
    });
    return () => {
      active = false;
    };
  }, [activeFile.code, mermaidRequestKey]);

  const sandboxHtml = useMemo(() => {
    if (effectiveLang === 'jsx' || effectiveLang === 'tsx') {
      if (!reactRuntime) return '';
      const built = buildJsxSandboxDocument(activeFile.code, reactRuntime, effectiveLang);
      return built.html;
    }
    return buildSandboxedHtmlDocument(activeFile.code);
  }, [activeFile.code, effectiveLang, reactRuntime]);

  const renderKey = `${artifact.id}:${activeFile.path}:v${versionCount}:${reloadNonce}:${reactRuntime ? 'rt' : 'no'}`;

  const postArtifactHtml = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win || !sandboxHtml || renderedRenderKeyRef.current === renderKey) return;
    renderedRenderKeyRef.current = renderKey;
    win.postMessage({ __type: 'render-artifact', html: sandboxHtml }, '*');
  }, [renderKey, sandboxHtml]);

  useEffect(() => {
    if (iframeLoadedRef.current && tab === 'preview' && sandboxHtml) {
      postArtifactHtml();
    }
  }, [postArtifactHtml, sandboxHtml, tab]);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return;
      const data = ev.data as { __type?: string; message?: unknown } | null;
      if (!data || typeof data !== 'object') return;
      if (data.__type === 'artifact-sandbox-ready') {
        iframeLoadedRef.current = true;
        postArtifactHtml();
      } else if (data.__type === 'artifact-runtime-error') {
        setRuntimeError(
          typeof data.message === 'string' && data.message.trim()
            ? data.message
            : 'Runtime script error in artifact.',
        );
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [postArtifactHtml]);

  const handleApplyEdit = () => {
    setFilesState((prev) =>
      prev.map((f) => (f.path === activeFile.path ? { ...f, code: editorText } : f)),
    );
    setVersionCount((v) => v + 1);
    setRuntimeError(null);
    renderedRenderKeyRef.current = '';
    if (canRenderPreview) {
      setTab('preview');
    } else {
      setTab('diff');
    }
  };

  const handleResetToOriginal = () => {
    setFilesState(initialFiles);
    setEditorText(originalFile.code);
    setVersionCount(1);
    setRuntimeError(null);
    renderedRenderKeyRef.current = '';
  };

  const diffResult = useMemo(
    () => computeUnifiedDiff(originalFile.code, activeFile.code),
    [activeFile.code, originalFile.code],
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDownload = () => {
    const blob = new Blob([activeFile.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sanitizeFilename(activeFile.path.split('/').pop() || 'artifact.txt');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadZip = () => {
    triggerProjectZipDownload(filesState, artifact.title);
  };

  const handleReload = () => {
    renderedRenderKeyRef.current = '';
    setRuntimeError(null);
    setReloadNonce((n) => n + 1);
  };

  const triggerAiRevise = (instruction: string) => {
    const trimmed = instruction.trim();
    if (!trimmed || isActiveStreaming || enabledModelsCount === 0) return;
    setAiRevisionPrompt('');
    void sendMessage(
      `Revise \`${activeFile.path}\` with this instruction: ${trimmed}\n\nReturn the updated code in a labeled \`\`\`${activeFile.language}\` fence:\n\n\`\`\`${activeFile.language}\n// ${activeFile.path}\n${activeFile.code}\n\`\`\``,
    );
  };

  const usesIframePostMessage =
    effectiveLang === 'html' || effectiveLang === 'jsx' || effectiveLang === 'tsx';

  return (
    <aside
      aria-label="Artifact preview panel"
      data-testid="artifact-panel"
      className="fixed inset-y-0 right-0 z-30 flex w-full flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl sm:w-[490px] xl:static xl:w-[540px] xl:shadow-none"
    >
      {/* Top Header */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 truncate text-sm font-semibold text-[var(--text-primary)]">
            <span className="truncate">{artifact.title}</span>
            {versionCount > 1 && (
              <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                v{versionCount}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
            <ShieldCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
            <span>Sandboxed · No network · Isolated origin</span>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
            {canRenderPreview && (
              <button
                type="button"
                onClick={() => setTab('preview')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
                  tab === 'preview'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <Eye className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Preview</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('code')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
                tab === 'code'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Code</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditorText(activeFile.code);
                setTab('edit');
              }}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
                tab === 'edit'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Pencil className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Canvas</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('diff')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
                tab === 'diff'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <GitCompare className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Diff</span>
            </button>
          </div>

          {tab === 'preview' && usesIframePostMessage && (
            <button
              type="button"
              onClick={handleReload}
              title="Reload artifact preview"
              aria-label="Reload artifact preview"
              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/10"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            title="Copy active file"
            aria-label="Copy artifact code"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/10"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
          </button>

          {filesState.length > 1 ? (
            <button
              type="button"
              onClick={handleDownloadZip}
              title="Download multi-file bundle (.zip)"
              aria-label="Download project zip"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              <Archive className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>.zip</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleDownload}
              title="Download artifact"
              aria-label="Download artifact"
              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/10"
            >
              <Download className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close artifact panel"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Multi-file Switcher Strip */}
      {filesState.length > 1 && (
        <div
          data-testid="artifact-file-tabs"
          className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2 text-xs"
        >
          {filesState.map((file) => (
            <button
              key={file.path}
              type="button"
              onClick={() => handleSelectFile(file.path)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] transition ${
                file.path === activeFile.path
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <FileCode2 className="h-3 w-3" />
              <span>{file.path}</span>
            </button>
          ))}
        </div>
      )}

      {/* Runtime / Compile Error Banner */}
      {(runtimeError || mermaidError) && tab === 'preview' && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="truncate">Preview error: {runtimeError || mermaidError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setRuntimeError(null);
              setMermaidResult(null);
            }}
            aria-label="Dismiss preview error"
            className="shrink-0 rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Body Area */}
      <div className="flex flex-1 flex-col overflow-auto p-4">
        {tab === 'code' ? (
          <pre className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--code-bg)] p-4 font-mono text-xs leading-relaxed text-[var(--text-primary)]">
            <code>{activeFile.code}</code>
          </pre>
        ) : tab === 'edit' ? (
          <div className="flex flex-1 flex-col gap-3">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span className="font-mono">{activeFile.path}</span>
              <div className="flex items-center gap-2">
                {versionCount > 1 && (
                  <button
                    type="button"
                    onClick={handleResetToOriginal}
                    className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] hover:bg-[var(--bg-elevated)]"
                  >
                    Reset to v1
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleApplyEdit}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1 font-semibold text-white hover:bg-[var(--accent-hover)]"
                >
                  <Play className="h-3 w-3" />
                  <span>Apply &amp; Preview</span>
                </button>
              </div>
            </div>
            <textarea
              aria-label="Canvas code editor"
              value={editorText}
              onChange={(e) => setEditorText(e.target.value)}
              spellCheck={false}
              className="min-h-[360px] flex-1 resize-none rounded-xl border border-[var(--border-subtle)] bg-[var(--code-bg)] p-3.5 font-mono text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
        ) : tab === 'diff' ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2 text-xs">
              <span className="font-medium text-[var(--text-primary)]">
                Diff vs v1 ({activeFile.path})
              </span>
              <div className="flex items-center gap-2 font-mono text-[11px]">
                <span className="text-emerald-600 dark:text-emerald-400">+{diffResult.addedCount}</span>
                <span className="text-red-600 dark:text-red-400">-{diffResult.removedCount}</span>
              </div>
            </div>
            {diffResult.addedCount === 0 && diffResult.removedCount === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-muted)]">
                No edits yet. Switch to the Canvas tab to edit and see a live line diff.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--code-bg)] font-mono text-[11px]">
                {diffResult.lines.map((dl, idx) => (
                  <div
                    key={idx}
                    className={`flex gap-2 px-3 py-0.5 ${
                      dl.type === 'add'
                        ? 'bg-emerald-500/15 text-emerald-900 dark:text-emerald-200'
                        : dl.type === 'remove'
                          ? 'bg-red-500/15 text-red-900 dark:text-red-200'
                          : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    <span className="w-7 shrink-0 select-none text-right opacity-50">
                      {dl.oldLineNumber ?? ''}
                    </span>
                    <span className="w-7 shrink-0 select-none text-right opacity-50">
                      {dl.newLineNumber ?? ''}
                    </span>
                    <span className="w-3 shrink-0 select-none font-bold">
                      {dl.type === 'add' ? '+' : dl.type === 'remove' ? '-' : ' '}
                    </span>
                    <span className="whitespace-pre">{dl.line}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : effectiveLang === 'markdown' ? (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-4">
            <MarkdownRenderer content={activeFile.code} />
          </div>
        ) : effectiveLang === 'svg' ? (
          <iframe
            title={artifact.title}
            sandbox=""
            srcDoc={buildSandboxedSvgDocument(activeFile.code)}
            className="h-full min-h-[360px] w-full flex-1 rounded-xl border border-[var(--border-subtle)] bg-white"
          />
        ) : effectiveLang === 'mermaid' ? (
          mermaidSvg ? (
            <iframe
              title={`${artifact.title} (Mermaid)`}
              sandbox=""
              srcDoc={buildSandboxedSvgDocument(mermaidSvg)}
              className="h-full min-h-[360px] w-full flex-1 rounded-xl border border-[var(--border-subtle)] bg-white"
            />
          ) : (
            <div className="flex h-64 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] text-xs text-[var(--text-muted)]">
              {mermaidError ? 'Check Mermaid syntax in Code/Canvas tab.' : 'Rendering diagram…'}
            </div>
          )
        ) : usesIframePostMessage ? (
          (effectiveLang === 'jsx' || effectiveLang === 'tsx') && !reactRuntime ? (
            <div className="flex h-64 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] text-xs text-[var(--text-muted)]">
              Loading isolated React 19 sandbox runtime…
            </div>
          ) : (
            <iframe
              key={renderKey}
              ref={iframeRef}
              title={artifact.title}
              sandbox="allow-scripts"
              src="/artifact-sandbox.html"
              onLoad={() => {
                iframeLoadedRef.current = true;
                postArtifactHtml();
              }}
              className="h-full min-h-[460px] w-full flex-1 rounded-xl border border-[var(--border-subtle)] bg-white"
            />
          )
        ) : (
          <pre className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--code-bg)] p-4 font-mono text-xs leading-relaxed text-[var(--text-primary)]">
            <code>{activeFile.code}</code>
          </pre>
        )}
      </div>

      {/* Canvas Quick AI Revisions Footer */}
      <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-main)] px-4 py-2.5 text-xs">
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          <Sparkles className="h-3 w-3 text-[var(--accent)]" />
          <span className="font-medium text-[var(--text-secondary)]">Canvas AI:</span>
          {['Refactor cleaner', 'Add error handling', 'Optimize & document'].map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={isActiveStreaming || enabledModelsCount === 0}
              onClick={() => triggerAiRevise(chip)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              {chip}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            triggerAiRevise(aiRevisionPrompt);
          }}
          className="flex gap-1.5"
        >
          <input
            type="text"
            placeholder="Ask AI to edit or extend this file…"
            value={aiRevisionPrompt}
            onChange={(e) => setAiRevisionPrompt(e.target.value)}
            className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!aiRevisionPrompt.trim() || isActiveStreaming || enabledModelsCount === 0}
            className="rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
          >
            Revise
          </button>
        </form>
      </div>
    </aside>
  );
}

export function ArtifactPanel({ artifact, onClose }: ArtifactPanelProps) {
  if (!artifact) return null;
  return <ArtifactPanelBody key={artifact.id} artifact={artifact} onClose={onClose} />;
}

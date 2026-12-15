import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HLJSApi } from 'highlight.js';
import {
  AlertTriangle,
  Archive,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileCode2,
  FilePlus2,
  GitCompare,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Pencil,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Tablet,
  Terminal,
  Trash2,
  WrapText,
  X,
} from 'lucide-react';
import { computeUnifiedDiff } from '../lib/diff';
import { buildJsxSandboxDocument, loadSandboxReactRuntime } from '../lib/jsxSandbox';
import { renderMermaidToSafeSvg } from '../lib/mermaidRender';
import {
  buildSandboxedMultiFileHtmlDocument,
  buildSandboxedSvgDocument,
  sanitizeFilename,
  sanitizeHtml,
} from '../lib/sanitize';
import { triggerProjectZipDownload } from '../lib/zipExport';
import { useChatStore } from '../store/chatStore';
import type { ArtifactPreview, ArtifactProjectFile } from '../types/chat';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ArtifactPanelProps {
  artifact: ArtifactPreview | null;
  onClose: () => void;
}

type CanvasTab = 'preview' | 'code' | 'edit' | 'diff';
type PreviewViewport = 'desktop' | 'tablet' | 'mobile';
type PreviewTheme = 'light' | 'dark';

interface ConsoleEntry {
  id: number;
  level: 'log' | 'info' | 'warn' | 'error' | 'debug';
  text: string;
}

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
  if (ext === 'css') return 'css';
  if (ext === 'js' || ext === 'mjs') return 'javascript';
  if (ext === 'ts') return 'typescript';
  if (ext === 'json') return 'json';
  return lowerLang || 'plaintext';
}

function isPreviewableLang(lang: string): boolean {
  return ['html', 'svg', 'markdown', 'mermaid', 'jsx', 'tsx'].includes(lang);
}

function findPreviewEntryFile(
  activeFile: ArtifactProjectFile,
  filesState: ArtifactProjectFile[],
): ArtifactProjectFile | null {
  if (isPreviewableLang(normalizeFileLanguage(activeFile))) {
    return activeFile;
  }
  const priorityOrder = ['html', 'jsx', 'tsx', 'svg', 'mermaid', 'markdown'];
  for (const kind of priorityOrder) {
    const htmlNamed = filesState.find(
      (f) =>
        normalizeFileLanguage(f) === kind &&
        /(?:^|\/)(?:index|app|main)\./i.test(f.path),
    );
    if (htmlNamed) return htmlNamed;
    const anyMatch = filesState.find((f) => normalizeFileLanguage(f) === kind);
    if (anyMatch) return anyMatch;
  }
  return null;
}

function highlightCodeToSafeHtml(
  code: string,
  language: string,
  hljs: HLJSApi | null,
): {
  safeHtml: string;
  lineCount: number;
} {
  const lineCount = code.split(/\r?\n/).length;
  const resolvedLang =
    language === 'jsx'
      ? 'javascript'
      : language === 'tsx'
        ? 'typescript'
        : language === 'mermaid'
          ? 'markdown'
          : language;

  if (hljs) {
    try {
      const rendered =
        resolvedLang && hljs.getLanguage(resolvedLang)
          ? hljs.highlight(code, { language: resolvedLang, ignoreIllegals: true }).value
          : hljs.highlightAuto(code).value;
      return { safeHtml: sanitizeHtml(rendered), lineCount };
    } catch {
      // Fallback below
    }
  }

  return {
    safeHtml: sanitizeHtml(
      code
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;'),
    ),
    lineCount,
  };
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

  const previewTargetFile = useMemo(
    () => findPreviewEntryFile(activeFile, filesState),
    [activeFile, filesState],
  );
  const previewLang = previewTargetFile ? normalizeFileLanguage(previewTargetFile) : effectiveLang;
  const canRenderPreview = Boolean(previewTargetFile);

  const [tab, setTab] = useState<CanvasTab>(() => (canRenderPreview ? 'preview' : 'code'));
  const [editorText, setEditorText] = useState<string>(activeFile.code);
  const [versionCount, setVersionCount] = useState<number>(1);
  const [liveSync, setLiveSync] = useState<boolean>(false);
  const [aiRevisionPrompt, setAiRevisionPrompt] = useState('');

  // Studio workspace states
  const [panelWidth, setPanelWidth] = useState<number>(560);
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');
  const [previewTheme, setPreviewTheme] = useState<PreviewTheme>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light',
  );
  const [wrapCode, setWrapCode] = useState<boolean>(false);
  const [consoleOpen, setConsoleOpen] = useState<boolean>(false);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);
  const [blockedCdnUrls, setBlockedCdnUrls] = useState<string[]>([]);
  const [newFileOpen, setNewFileOpen] = useState<boolean>(false);
  const [newFileName, setNewFileName] = useState<string>('');

  const [copied, setCopied] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [hljsMod, setHljsMod] = useState<HLJSApi | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [mermaidResult, setMermaidResult] = useState<{
    key: string;
    svg: string | null;
    error: string | null;
  } | null>(null);
  const [reactRuntime, setReactRuntime] = useState<string | null>(null);

  const mermaidRequestKey =
    previewLang === 'mermaid' && previewTargetFile
      ? `${previewTargetFile.path}:${previewTargetFile.code}:${reloadNonce}:${previewTheme}`
      : '';
  const mermaidSvg =
    mermaidRequestKey && mermaidResult?.key === mermaidRequestKey ? mermaidResult.svg : null;
  const mermaidError =
    mermaidRequestKey && mermaidResult?.key === mermaidRequestKey ? mermaidResult.error : null;

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const readyForKeyRef = useRef<string>('');
  const deliveredKeyRef = useRef<string>('');
  const acknowledgedKeyRef = useRef<string>('');
  const consoleSeqRef = useRef<number>(1);

  const originalFile = initialFiles.find((f) => f.path === activeFile.path) ?? activeFile;

  const handleSelectFile = (nextPath: string) => {
    const nextFile = filesState.find((f) => f.path === nextPath);
    if (!nextFile) return;
    setActivePath(nextPath);
    setEditorText(nextFile.code);
    setRuntimeError(null);
    const nextLang = normalizeFileLanguage(nextFile);
    if (!isPreviewableLang(nextLang) && tab === 'preview') {
      // Editing sibling CSS/JS/TS stays intuitive in Code view while Preview runs bundle entry
      setTab('code');
    } else if (isPreviewableLang(nextLang) && tab === 'code') {
      setTab('preview');
    }
  };

  // Escape exits expanded studio overlay gracefully before closing panel
  useEffect(() => {
    if (!isExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isExpanded]);

  // Load React 19 browser runtime lazily when rendering JSX/TSX
  useEffect(() => {
    if (previewLang !== 'jsx' && previewLang !== 'tsx') return;
    let active = true;
    loadSandboxReactRuntime()
      .then((code) => {
        if (active) setReactRuntime(code);
      })
      .catch((err) => {
        if (active) {
          setRuntimeError(
            err instanceof Error ? err.message : 'Failed to load React sandbox runtime.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [previewLang]);

  // Lazily load highlight.js only when user inspects Code tab (keeps main chunk lean)
  useEffect(() => {
    if (tab !== 'code' || hljsMod) return;
    let active = true;
    import('highlight.js')
      .then((mod) => {
        if (active) setHljsMod(() => mod.default);
      })
      .catch(() => {
        // Ignore dynamic import failure; plaintext safeHtml fallback still renders cleanly
      });
    return () => {
      active = false;
    };
  }, [hljsMod, tab]);

  // Render Mermaid diagram to sanitized SVG when active
  useEffect(() => {
    if (!mermaidRequestKey || !previewTargetFile) return;
    let active = true;
    renderMermaidToSafeSvg(previewTargetFile.code, previewTheme === 'dark').then((res) => {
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
  }, [mermaidRequestKey, previewTargetFile, previewTheme]);

  const sandboxBuild = useMemo<{ html: string; compileError?: string }>(() => {
    if (!previewTargetFile) return { html: '' };
    if (previewLang === 'jsx' || previewLang === 'tsx') {
      if (!reactRuntime) return { html: '' };
      return buildJsxSandboxDocument(previewTargetFile.code, reactRuntime, previewLang, {
        projectFiles: filesState,
        entryPath: previewTargetFile.path,
        theme: previewTheme,
      });
    }
    return {
      html: buildSandboxedMultiFileHtmlDocument(previewTargetFile.code, filesState, {
        theme: previewTheme,
      }),
    };
  }, [filesState, previewLang, previewTargetFile, previewTheme, reactRuntime]);

  const sandboxHtml = sandboxBuild.html;
  const compileErrorMessage = sandboxBuild.compileError ?? null;
  const usesIframePostMessage =
    previewLang === 'html' || previewLang === 'jsx' || previewLang === 'tsx';

  const renderKey = `${artifact.id}:${previewTargetFile?.path ?? ''}:v${versionCount}:${reloadNonce}:${previewTheme}:${reactRuntime ? 'rt' : 'no'}`;

  // Always invalidate handshake refs when mounting a fresh iframe, changing tab, or bumping version
  useEffect(() => {
    readyForKeyRef.current = '';
    deliveredKeyRef.current = '';
    acknowledgedKeyRef.current = '';
  }, [renderKey, tab]);

  const deliverHtmlToReadySandbox = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win || !sandboxHtml) return;
    if (readyForKeyRef.current !== renderKey) return;
    if (deliveredKeyRef.current === renderKey) return;
    deliveredKeyRef.current = renderKey;
    win.postMessage({ __type: 'render-artifact', html: sandboxHtml }, '*');
  }, [renderKey, sandboxHtml]);

  // If handshake ready arrived before async runtime/html finished, deliver immediately
  useEffect(() => {
    if (tab === 'preview' && usesIframePostMessage && sandboxHtml) {
      deliverHtmlToReadySandbox();
    }
  }, [deliverHtmlToReadySandbox, sandboxHtml, tab, usesIframePostMessage]);

  // Watchdog retry ping if onLoad finished cleanly without receiving ready/ack
  const handleIframeLoad = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    if (readyForKeyRef.current === renderKey) {
      deliverHtmlToReadySandbox();
      return;
    }
    try {
      win.postMessage({ __type: 'artifact-ping' }, '*');
    } catch {
      // Ignore unmounted frame errors
    }
    window.setTimeout(() => {
      if (acknowledgedKeyRef.current !== renderKey && iframeRef.current?.contentWindow) {
        try {
          iframeRef.current.contentWindow.postMessage({ __type: 'artifact-ping' }, '*');
        } catch {
          // Ignore unmounted frame errors
        }
      }
    }, 180);
  }, [deliverHtmlToReadySandbox, renderKey]);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return;
      const data = ev.data as {
        __type?: string;
        message?: unknown;
        level?: string;
        text?: unknown;
        blockedUri?: unknown;
      } | null;
      if (!data || typeof data !== 'object') return;

      if (data.__type === 'artifact-sandbox-ready') {
        readyForKeyRef.current = renderKey;
        deliverHtmlToReadySandbox();
      } else if (data.__type === 'artifact-rendered') {
        acknowledgedKeyRef.current = renderKey;
      } else if (data.__type === 'artifact-runtime-error') {
        const errMsg =
          typeof data.message === 'string' && data.message.trim()
            ? data.message
            : 'Runtime script error in artifact.';
        setRuntimeError(errMsg);
        setConsoleLogs((prev) => [
          ...prev.slice(-99),
          { id: consoleSeqRef.current++, level: 'error', text: errMsg },
        ]);
      } else if (data.__type === 'artifact-console') {
        const text = typeof data.text === 'string' ? data.text : '';
        if (!text) return;
        const level: ConsoleEntry['level'] =
          data.level === 'warn' ||
          data.level === 'error' ||
          data.level === 'info' ||
          data.level === 'debug'
            ? data.level
            : 'log';
        setConsoleLogs((prev) => [
          ...prev.slice(-99),
          { id: consoleSeqRef.current++, level, text },
        ]);
      } else if (data.__type === 'artifact-csp-violation') {
        const uri = typeof data.blockedUri === 'string' ? data.blockedUri : '';
        if (!uri) return;
        setBlockedCdnUrls((prev) => (prev.includes(uri) ? prev : [...prev.slice(-5), uri]));
        setConsoleLogs((prev) => [
          ...prev.slice(-99),
          {
            id: consoleSeqRef.current++,
            level: 'warn',
            text: `Blocked external resource in offline sandbox: ${uri}`,
          },
        ]);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [deliverHtmlToReadySandbox, renderKey]);

  const applyEditorChanges = useCallback(
    (switchToPreview: boolean) => {
      setFilesState((prev) =>
        prev.map((f) => (f.path === activeFile.path ? { ...f, code: editorText } : f)),
      );
      setVersionCount((v) => v + 1);
      setRuntimeError(null);
      setBlockedCdnUrls([]);
      setConsoleLogs([]);
      readyForKeyRef.current = '';
      deliveredKeyRef.current = '';
      acknowledgedKeyRef.current = '';
      if (switchToPreview) {
        setTab(canRenderPreview ? 'preview' : 'diff');
      }
    },
    [activeFile.path, canRenderPreview, editorText],
  );

  // Optional debounced Live Sync while editing in Canvas
  useEffect(() => {
    if (!liveSync || tab !== 'edit' || editorText === activeFile.code) return;
    const timer = window.setTimeout(() => {
      applyEditorChanges(false);
    }, 550);
    return () => window.clearTimeout(timer);
  }, [activeFile.code, applyEditorChanges, editorText, liveSync, tab]);

  const handleResetToOriginal = () => {
    setFilesState(initialFiles);
    setEditorText(originalFile.code);
    setVersionCount(1);
    setRuntimeError(null);
    setBlockedCdnUrls([]);
    setConsoleLogs([]);
    readyForKeyRef.current = '';
    deliveredKeyRef.current = '';
    acknowledgedKeyRef.current = '';
  };

  const handleAddFile = () => {
    const safeName = sanitizeFilename(newFileName).replace(/\s+/g, '-');
    if (!safeName || !safeName.includes('.')) return;
    if (filesState.some((f) => f.path.toLowerCase() === safeName.toLowerCase())) {
      setActivePath(safeName);
      setNewFileOpen(false);
      setNewFileName('');
      return;
    }
    const ext = safeName.split('.').pop()?.toLowerCase() ?? 'txt';
    const starter =
      ext === 'css'
        ? '/* Custom styles */\n'
        : ext === 'html'
          ? '<!doctype html>\n<html lang="en">\n<body>\n  <h1>New Page</h1>\n</body>\n</html>\n'
          : '// New module\n';
    const nextFile: ArtifactProjectFile = {
      path: safeName,
      language: ext,
      code: starter,
    };
    setFilesState((prev) => [...prev, nextFile]);
    setActivePath(safeName);
    setEditorText(starter);
    setVersionCount((v) => v + 1);
    setNewFileName('');
    setNewFileOpen(false);
    setTab('edit');
  };

  const diffResult = useMemo(
    () => computeUnifiedDiff(originalFile.code, activeFile.code),
    [activeFile.code, originalFile.code],
  );

  const highlightedCode = useMemo(
    () => (tab === 'code' ? highlightCodeToSafeHtml(activeFile.code, effectiveLang, hljsMod) : null),
    [activeFile.code, effectiveLang, hljsMod, tab],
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
    readyForKeyRef.current = '';
    deliveredKeyRef.current = '';
    acknowledgedKeyRef.current = '';
    setRuntimeError(null);
    setBlockedCdnUrls([]);
    setConsoleLogs([]);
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

  const startResizeDrag = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (isExpanded) return;
    ev.preventDefault();
    const startX = ev.clientX;
    const startWidth = panelWidth;
    const onMove = (moveEv: MouseEvent) => {
      const delta = startX - moveEv.clientX;
      setPanelWidth(Math.max(420, Math.min(920, startWidth + delta)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const activeError = runtimeError || compileErrorMessage || mermaidError;
  const consoleErrorCount = consoleLogs.filter((c) => c.level === 'error').length;
  const isEditingDirty = tab === 'edit' && editorText !== activeFile.code;

  const viewportFrameStyle = useMemo(() => {
    if (viewport === 'mobile') return { width: '375px', maxWidth: '100%' };
    if (viewport === 'tablet') return { width: '768px', maxWidth: '100%' };
    return { width: '100%' };
  }, [viewport]);

  return (
    <aside
      aria-label="Artifact preview panel"
      data-testid="artifact-panel"
      style={isExpanded ? undefined : ({ '--panel-width': `${panelWidth}px` } as React.CSSProperties)}
      className={
        isExpanded
          ? 'fixed inset-2 sm:inset-4 z-40 flex flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl'
          : 'fixed inset-y-0 right-0 z-30 flex w-full flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl sm:w-[490px] xl:static xl:w-[var(--panel-width,560px)] xl:shrink-0 xl:shadow-none'
      }
    >
      {/* Drag-to-resize left edge handle on xl screens */}
      {!isExpanded && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize artifact panel"
          tabIndex={0}
          onMouseDown={startResizeDrag}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setPanelWidth((w) => Math.min(920, w + 32));
            if (e.key === 'ArrowRight') setPanelWidth((w) => Math.max(420, w - 32));
          }}
          className="hidden xl:block absolute inset-y-0 left-0 z-10 w-1 cursor-col-resize bg-transparent transition hover:bg-[var(--accent)]/40 focus:bg-[var(--accent)]/60 focus:outline-none"
        />
      )}

      {/* Clean Two-Row Header (zero height clipping or text squeeze) */}
      <header className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
        {/* Row 1: Title, Version/File Badges, Security Status & Actions */}
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {artifact.title}
              </h2>
              {versionCount > 1 && (
                <span className="shrink-0 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent)]">
                  v{versionCount}
                </span>
              )}
              {filesState.length > 1 && (
                <span className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                  {filesState.length} files
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="truncate">Isolated sandbox · Offline · No cookies or DOM access</span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setIsExpanded((v) => !v)}
              title={isExpanded ? 'Dock panel (Esc)' : 'Expand Studio view'}
              aria-label={isExpanded ? 'Collapse artifact panel' : 'Expand artifact panel'}
              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
            >
              {isExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>

            {tab === 'preview' && (usesIframePostMessage || previewLang === 'mermaid') && (
              <button
                type="button"
                onClick={handleReload}
                title="Reload artifact preview"
                aria-label="Reload artifact preview"
                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={handleCopy}
              title="Copy active file"
              aria-label="Copy artifact code"
              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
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
                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
              >
                <Download className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close artifact panel"
              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Row 2: Segmented Tabs + Contextual Preview / Code Toolbar */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
            {canRenderPreview && (
              <button
                type="button"
                onClick={() => setTab('preview')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                  tab === 'preview'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Eye className="h-3.5 w-3.5" />
                <span>Preview</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('code')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                tab === 'code'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>Code</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditorText(activeFile.code);
                setTab('edit');
              }}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                tab === 'edit'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Canvas</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('diff')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                tab === 'diff'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <GitCompare className="h-3.5 w-3.5" />
              <span>Diff</span>
            </button>
          </div>

          {tab === 'preview' && canRenderPreview && (
            <div className="flex items-center gap-1">
              {previewLang !== 'markdown' && (
                <div
                  role="group"
                  aria-label="Preview viewport size"
                  className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5"
                >
                  {(
                    [
                      { id: 'desktop', icon: Monitor, label: 'Desktop width' },
                      { id: 'tablet', icon: Tablet, label: 'Tablet width (768px)' },
                      { id: 'mobile', icon: Smartphone, label: 'Mobile width (375px)' },
                    ] as const
                  ).map((vp) => {
                    const Icon = vp.icon;
                    return (
                      <button
                        key={vp.id}
                        type="button"
                        onClick={() => setViewport(vp.id)}
                        title={vp.label}
                        aria-label={vp.label}
                        aria-pressed={viewport === vp.id}
                        className={`rounded p-1 transition ${
                          viewport === vp.id
                            ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </button>
                    );
                  })}
                </div>
              )}

              {previewLang !== 'markdown' && (
                <button
                  type="button"
                  onClick={() => setPreviewTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                  title={`Switch preview surface to ${previewTheme === 'light' ? 'dark' : 'light'}`}
                  aria-label="Toggle preview theme"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {previewTheme === 'light' ? (
                    <Sun className="h-3.5 w-3.5" />
                  ) : (
                    <Moon className="h-3.5 w-3.5" />
                  )}
                </button>
              )}

              {usesIframePostMessage && (
                <button
                  type="button"
                  onClick={() => setConsoleOpen((o) => !o)}
                  title="Toggle sandbox console logs"
                  aria-label="Toggle sandbox console"
                  aria-expanded={consoleOpen}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                    consoleOpen
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Terminal className="h-3.5 w-3.5" />
                  <span>Console</span>
                  {consoleLogs.length > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0 text-[10px] font-mono ${
                        consoleErrorCount > 0
                          ? 'bg-red-500/20 text-red-600 dark:text-red-300'
                          : 'bg-black/10 dark:bg-white/10'
                      }`}
                    >
                      {consoleLogs.length}
                    </span>
                  )}
                </button>
              )}
            </div>
          )}

          {tab === 'code' && (
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <span className="font-mono uppercase">{effectiveLang}</span>
              <button
                type="button"
                onClick={() => setWrapCode((w) => !w)}
                title="Toggle line wrapping"
                aria-pressed={wrapCode}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${
                  wrapCode
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                }`}
              >
                <WrapText className="h-3 w-3" />
                <span>Wrap</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Multi-file Switcher Strip + Quick New File */}
      {(filesState.length > 1 || tab === 'edit') && (
        <div
          data-testid="artifact-file-tabs"
          className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-1.5 text-xs"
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

          {tab === 'edit' && !newFileOpen && (
            <button
              type="button"
              onClick={() => setNewFileOpen(true)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-dashed border-[var(--border-strong)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <FilePlus2 className="h-3 w-3" />
              <span>Add file</span>
            </button>
          )}

          {tab === 'edit' && newFileOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAddFile();
              }}
              className="inline-flex shrink-0 items-center gap-1"
            >
              <input
                type="text"
                autoFocus
                placeholder="styles.css"
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                className="w-28 rounded-md border border-[var(--accent)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)] focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] font-medium text-white"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewFileOpen(false);
                  setNewFileName('');
                }}
                className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                aria-label="Cancel add file"
              >
                <X className="h-3 w-3" />
              </button>
            </form>
          )}

          {tab === 'preview' &&
            previewTargetFile &&
            previewTargetFile.path !== activeFile.path && (
              <span className="ml-auto shrink-0 rounded-md bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                Entry: {previewTargetFile.path}
              </span>
            )}
        </div>
      )}

      {/* Blocked External CDN Notice Banner */}
      {blockedCdnUrls.length > 0 && tab === 'preview' && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-500/30 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-900 dark:text-sky-200"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
            <span className="truncate">
              External CDN blocked in offline sandbox ({blockedCdnUrls.length} URL
              {blockedCdnUrls.length > 1 ? 's' : ''}).
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isActiveStreaming || enabledModelsCount === 0}
              onClick={() =>
                triggerAiRevise(
                  `Replace external network/CDN dependencies (${blockedCdnUrls.join(', ')}) with pure self-contained inline CSS/SVG/JavaScript so everything renders cleanly offline with zero external URLs.`,
                )
              }
              className="rounded-md bg-sky-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-sky-700 disabled:opacity-50"
            >
              Inline offline with AI
            </button>
            <button
              type="button"
              onClick={() => setBlockedCdnUrls([])}
              aria-label="Dismiss CDN notice"
              className="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Runtime / Compile Error Banner */}
      {activeError && tab === 'preview' && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="truncate">Preview error: {activeError}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isActiveStreaming || enabledModelsCount === 0}
              onClick={() =>
                triggerAiRevise(
                  `Fix this runtime/syntax error cleanly while preserving all intended functionality: ${activeError}`,
                )
              }
              className="rounded-md bg-amber-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-amber-700 disabled:opacity-50"
            >
              Fix with AI
            </button>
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
        </div>
      )}

      {/* Body Area */}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto bg-[var(--bg-main)]/40 p-3 sm:p-4">
        {tab === 'code' && highlightedCode ? (
          <div className="overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--code-bg)] text-xs">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--code-header)] px-3 py-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
              <span>{activeFile.path}</span>
              <span>
                {highlightedCode.lineCount} lines · {activeFile.code.length.toLocaleString()} chars
              </span>
            </div>
            <div className="flex overflow-x-auto p-3 font-mono text-[12px] leading-6">
              {!wrapCode && (
                <div
                  aria-hidden="true"
                  className="mr-3 select-none border-r border-[var(--border-subtle)] pr-3 text-right text-[11px] leading-6 text-[var(--text-muted)] opacity-70"
                >
                  {Array.from({ length: highlightedCode.lineCount }, (_, idx) => (
                    <div key={idx}>{idx + 1}</div>
                  ))}
                </div>
              )}
              <pre className={`min-w-0 flex-1 ${wrapCode ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}`}>
                <code
                  className="hljs block leading-6"
                  dangerouslySetInnerHTML={{ __html: highlightedCode.safeHtml }}
                />
              </pre>
            </div>
          </div>
        ) : tab === 'edit' ? (
          <div className="flex flex-1 flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
              <div className="flex items-center gap-2">
                <span className="font-mono font-medium text-[var(--text-primary)]">
                  {activeFile.path}
                </span>
                {isEditingDirty && (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                    Unsaved
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {canRenderPreview && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]">
                    <input
                      type="checkbox"
                      checked={liveSync}
                      onChange={(e) => setLiveSync(e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    <span>Live sync</span>
                  </label>
                )}
                {versionCount > 1 && (
                  <button
                    type="button"
                    onClick={handleResetToOriginal}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] hover:bg-[var(--bg-elevated)]"
                  >
                    Reset to v1
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => applyEditorChanges(true)}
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
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  applyEditorChanges(true);
                }
              }}
              spellCheck={false}
              className="min-h-[360px] flex-1 resize-none rounded-xl border border-[var(--border-subtle)] bg-[var(--code-bg)] p-3.5 font-mono text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>
                {editorText.split(/\r?\n/).length} lines · {editorText.length.toLocaleString()} chars
              </span>
              <span>Tip: Ctrl/Cmd + Enter to Apply &amp; Preview</span>
            </div>
          </div>
        ) : tab === 'diff' ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs">
              <span className="font-medium text-[var(--text-primary)]">
                Diff vs v1 ({activeFile.path})
              </span>
              <div className="flex items-center gap-2 font-mono text-[11px]">
                <span className="text-emerald-600 dark:text-emerald-400">
                  +{diffResult.addedCount}
                </span>
                <span className="text-red-600 dark:text-red-400">-{diffResult.removedCount}</span>
              </div>
            </div>
            {diffResult.addedCount === 0 && diffResult.removedCount === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center text-xs text-[var(--text-muted)]">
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
        ) : previewLang === 'markdown' && previewTargetFile ? (
          <div className="mx-auto w-full max-w-3xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xs">
            <MarkdownRenderer content={previewTargetFile.code} />
          </div>
        ) : previewLang === 'svg' && previewTargetFile ? (
          <div className="flex flex-1 justify-center">
            <iframe
              title={artifact.title}
              sandbox=""
              srcDoc={buildSandboxedSvgDocument(previewTargetFile.code)}
              style={viewportFrameStyle}
              className={`h-full min-h-[420px] rounded-xl border border-[var(--border-subtle)] shadow-2xs ${
                previewTheme === 'dark' ? 'bg-[#181715]' : 'bg-white'
              }`}
            />
          </div>
        ) : previewLang === 'mermaid' ? (
          mermaidSvg ? (
            <div className="flex flex-1 justify-center">
              <iframe
                title={`${artifact.title} (Mermaid)`}
                sandbox=""
                srcDoc={buildSandboxedSvgDocument(mermaidSvg)}
                style={viewportFrameStyle}
                className={`h-full min-h-[420px] rounded-xl border border-[var(--border-subtle)] shadow-2xs ${
                  previewTheme === 'dark' ? 'bg-[#181715]' : 'bg-white'
                }`}
              />
            </div>
          ) : (
            <div className="flex h-64 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-muted)]">
              {mermaidError ? 'Check Mermaid syntax in Code/Canvas tab.' : 'Rendering diagram…'}
            </div>
          )
        ) : usesIframePostMessage ? (
          (previewLang === 'jsx' || previewLang === 'tsx') && !reactRuntime ? (
            <div className="flex h-64 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-muted)]">
              Loading isolated React 19 sandbox runtime…
            </div>
          ) : (
            <div className="flex flex-1 justify-center">
              <iframe
                key={renderKey}
                ref={iframeRef}
                title={artifact.title}
                sandbox="allow-scripts"
                src="/artifact-sandbox.html"
                onLoad={handleIframeLoad}
                style={viewportFrameStyle}
                className={`h-full min-h-[460px] rounded-xl border border-[var(--border-subtle)] shadow-2xs transition-[width] duration-150 ${
                  previewTheme === 'dark' ? 'bg-[#181715]' : 'bg-white'
                }`}
              />
            </div>
          )
        ) : (
          <pre className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--code-bg)] p-4 font-mono text-xs leading-relaxed text-[var(--text-primary)]">
            <code>{activeFile.code}</code>
          </pre>
        )}
      </div>

      {/* Collapsible Sandbox Console Drawer */}
      {consoleOpen && usesIframePostMessage && (
        <div
          data-testid="artifact-console"
          className="border-t border-[var(--border-subtle)] bg-[#141413] text-[#e5e2da]"
        >
          <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-[11px]">
            <span className="font-mono font-medium">Sandbox Console ({consoleLogs.length})</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConsoleLogs([])}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-white/70 hover:bg-white/10 hover:text-white"
              >
                <Trash2 className="h-3 w-3" />
                <span>Clear</span>
              </button>
              <button
                type="button"
                onClick={() => setConsoleOpen(false)}
                aria-label="Close sandbox console"
                className="rounded p-0.5 text-white/70 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
          <div className="max-h-36 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-relaxed">
            {consoleLogs.length === 0 ? (
              <div className="text-white/45">
                No console output yet. `console.log`, warnings, and errors appear here.
              </div>
            ) : (
              consoleLogs.map((entry) => (
                <div
                  key={entry.id}
                  className={`border-b border-white/5 py-0.5 last:border-b-0 ${
                    entry.level === 'error'
                      ? 'text-red-300'
                      : entry.level === 'warn'
                        ? 'text-amber-300'
                        : entry.level === 'info'
                          ? 'text-sky-300'
                          : 'text-[#e5e2da]'
                  }`}
                >
                  <span className="mr-2 uppercase opacity-60">[{entry.level}]</span>
                  <span className="whitespace-pre-wrap break-words">{entry.text}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Canvas Quick AI Revisions Footer */}
      <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-main)] px-3.5 py-2.5 text-xs">
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          <Sparkles className="h-3 w-3 text-[var(--accent)]" />
          <span className="font-medium text-[var(--text-secondary)]">Canvas AI:</span>
          {[
            'Refactor cleaner',
            'Add error handling',
            'Make mobile responsive',
            'Optimize & document',
          ].map((chip) => (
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
            className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!aiRevisionPrompt.trim() || isActiveStreaming || enabledModelsCount === 0}
            className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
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

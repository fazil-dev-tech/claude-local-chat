import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { buildSandboxedHtmlDocument, buildSandboxedSvgDocument } from '../lib/sanitize';
import type { ArtifactPreview } from '../types/chat';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ArtifactPanelProps {
  artifact: ArtifactPreview | null;
  onClose: () => void;
}

function ArtifactPanelBody({
  artifact,
  onClose,
}: {
  artifact: ArtifactPreview;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'preview' | 'code'>('preview');
  const [copied, setCopied] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const renderedRenderKeyRef = useRef<string>('');

  const renderKey = `${artifact.id}:${reloadNonce}`;
  const sandboxHtml = useMemo(() => buildSandboxedHtmlDocument(artifact.code), [artifact.code]);

  const postArtifactHtml = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win || renderedRenderKeyRef.current === renderKey) return;
    renderedRenderKeyRef.current = renderKey;
    win.postMessage({ __type: 'render-artifact', html: sandboxHtml }, '*');
  }, [renderKey, sandboxHtml]);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return;
      const data = ev.data as { __type?: string; message?: unknown } | null;
      if (!data || typeof data !== 'object') return;
      if (data.__type === 'artifact-sandbox-ready') {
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

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(artifact.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDownload = () => {
    const ext = artifact.language === 'markdown' ? 'md' : artifact.language;
    const blob = new Blob([artifact.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `artifact.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleReload = () => {
    renderedRenderKeyRef.current = '';
    setRuntimeError(null);
    setReloadNonce((n) => n + 1);
  };

  return (
    <aside
      aria-label="Artifact preview panel"
      data-testid="artifact-panel"
      className="fixed inset-y-0 right-0 z-30 flex w-full flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl sm:w-[460px] xl:static xl:w-[500px] xl:shadow-none"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
            {artifact.title}
          </div>
          <div className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
            <ShieldCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
            <span>Sandboxed · No network · Isolated origin</span>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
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
              Preview
            </button>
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
              Code
            </button>
          </div>

          {tab === 'preview' && artifact.language !== 'markdown' && artifact.language !== 'svg' && (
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
            title="Copy artifact code"
            aria-label="Copy artifact code"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/10"
          >
            {copied ? (
              <Check className="h-4 w-4 text-emerald-600" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={handleDownload}
            title="Download artifact"
            aria-label="Download artifact"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Download className="h-4 w-4" />
          </button>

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

      {runtimeError && tab === 'preview' && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="truncate">Preview script error: {runtimeError}</span>
          </div>
          <button
            type="button"
            onClick={() => setRuntimeError(null)}
            aria-label="Dismiss preview error"
            className="shrink-0 rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="flex flex-1 flex-col overflow-auto p-4">
        {tab === 'code' ? (
          <pre className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--code-bg)] p-4 font-mono text-xs leading-relaxed text-[var(--text-primary)]">
            <code>{artifact.code}</code>
          </pre>
        ) : artifact.language === 'markdown' ? (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-4">
            <MarkdownRenderer content={artifact.code} />
          </div>
        ) : artifact.language === 'svg' ? (
          <iframe
            title={artifact.title}
            sandbox=""
            srcDoc={buildSandboxedSvgDocument(artifact.code)}
            className="h-full min-h-[360px] w-full flex-1 rounded-xl border border-[var(--border-subtle)] bg-white"
          />
        ) : (
          <iframe
            key={renderKey}
            ref={iframeRef}
            title={artifact.title}
            sandbox="allow-scripts"
            src="/artifact-sandbox.html"
            onLoad={postArtifactHtml}
            className="h-full min-h-[480px] w-full flex-1 rounded-xl border border-[var(--border-subtle)] bg-white"
          />
        )}
      </div>
    </aside>
  );
}

export function ArtifactPanel({ artifact, onClose }: ArtifactPanelProps) {
  if (!artifact) return null;
  return <ArtifactPanelBody key={artifact.id} artifact={artifact} onClose={onClose} />;
}

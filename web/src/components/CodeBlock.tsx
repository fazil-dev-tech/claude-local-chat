import React, { useState } from 'react';
import { Check, Copy, PanelRightOpen } from 'lucide-react';
import type { ArtifactPreview } from '../types/chat';

interface CodeBlockProps {
  language?: string;
  rawText: string;
  children: React.ReactNode;
  onOpenArtifact?: (artifact: ArtifactPreview) => void;
}

const PREVIEWABLE_LANGS: Record<string, 'html' | 'svg' | 'markdown'> = {
  html: 'html',
  htm: 'html',
  svg: 'svg',
  markdown: 'markdown',
  md: 'markdown',
};

export function CodeBlock({ language, rawText, children, onOpenArtifact }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const cleanLang = (language || 'text').toLowerCase();
  const artifactKind = PREVIEWABLE_LANGS[cleanLang];
  const canPreview =
    Boolean(artifactKind && onOpenArtifact) &&
    (rawText.length >= 120 || rawText.split(/\r?\n/).length >= 5);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API fallback ignored if denied
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--code-bg)]">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--code-header)] px-3.5 py-1.5 text-xs text-[var(--text-secondary)]">
        <span className="font-mono font-medium uppercase tracking-wide">{cleanLang}</span>
        <div className="flex items-center gap-1.5">
          {canPreview && artifactKind && onOpenArtifact && (
            <button
              type="button"
              onClick={() =>
                onOpenArtifact({
                  id: `block-${cleanLang}-${rawText.length}`,
                  language: artifactKind,
                  title:
                    artifactKind === 'html'
                      ? 'HTML Preview'
                      : artifactKind === 'svg'
                        ? 'SVG Graphic'
                        : 'Markdown Document',
                  code: rawText,
                })
              }
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              title="Open in side panel preview"
            >
              <PanelRightOpen className="h-3.5 w-3.5" />
              <span>Preview</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            aria-label={copied ? 'Copied code' : 'Copy code'}
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>
      <pre className="overflow-x-auto p-3.5 text-[0.85rem] leading-relaxed font-mono">
        {children}
      </pre>
    </div>
  );
}

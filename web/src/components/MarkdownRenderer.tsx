import React, { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { prepareStreamingMarkdown } from '../lib/markdownStreaming';
import { sanitizeUrl } from '../lib/sanitize';
import type { ArtifactPreview } from '../types/chat';
import { CodeBlock } from './CodeBlock';

interface MarkdownRendererProps {
  content: string;
  isStreaming?: boolean;
  onOpenArtifact?: (artifact: ArtifactPreview) => void;
}

function extractNodeText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return '';
}

export const MarkdownRenderer = React.memo(function MarkdownRenderer({
  content,
  isStreaming = false,
  onOpenArtifact,
}: MarkdownRendererProps) {
  const prepared = useMemo(
    () => prepareStreamingMarkdown(content, isStreaming),
    [content, isStreaming],
  );

  return (
    <div
      dir="auto"
      className={`claude-prose ${isStreaming ? 'streaming-cursor' : ''}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          [rehypeKatex, { throwOnError: false, strict: false }],
          [rehypeHighlight, { detect: false, ignoreMissing: true }],
        ]}
        urlTransform={(url) => sanitizeUrl(url, false)}
        components={{
          a({ href, children, ...props }) {
            const safeHref = sanitizeUrl(href, false);
            if (!safeHref) {
              return <span className="text-[var(--text-secondary)]">{children}</span>;
            }
            return (
              <a
                {...props}
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
              >
                {children}
              </a>
            );
          },
          img({ src, alt, ...props }) {
            const safeSrc = sanitizeUrl(src, true);
            if (!safeSrc) {
              return <span className="text-xs italic text-[var(--text-muted)]">[Blocked unsafe image]</span>;
            }
            return (
              <img
                {...props}
                src={safeSrc}
                alt={alt || 'Image'}
                className="my-2 max-h-96 rounded-lg border border-[var(--border-subtle)] object-contain"
              />
            );
          },
          pre({ children }) {
            const childArray = React.Children.toArray(children);
            const first = childArray[0];
            let language = 'text';
            if (React.isValidElement<{ className?: string }>(first)) {
              const cls = first.props.className || '';
              const match = /language-([a-zA-Z0-9_-]+)/.exec(cls);
              if (match?.[1]) {
                language = match[1];
              }
            }
            const rawText = extractNodeText(children).replace(/\n$/, '');
            return (
              <CodeBlock
                language={language}
                rawText={rawText}
                onOpenArtifact={onOpenArtifact}
              >
                {children}
              </CodeBlock>
            );
          },
        }}
      >
        {prepared}
      </ReactMarkdown>
    </div>
  );
});

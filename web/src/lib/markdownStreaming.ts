import type { AgentRunTrace, ArtifactPreview, ArtifactProjectFile } from '../types/chat';

/**
 * Smoothly stabilizes incomplete markdown constructs while streaming:
 * - auto-closes unclosed triple-backtick/tilde code fences so code blocks don't flash raw backticks
 * - auto-closes unclosed $$ display math blocks
 */
export function prepareStreamingMarkdown(raw: string, isStreaming: boolean): string {
  if (!isStreaming || !raw) return raw;

  let text = raw;
  const lines = text.split(/\r?\n/);

  let openFence: string | null = null;
  let displayMathCount = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? '```';
      if (!openFence) {
        openFence = marker[0]!.repeat(marker.length);
      } else if (trimmed.startsWith(openFence) && trimmed.length === openFence.length) {
        openFence = null;
      } else if (
        trimmed[0] === openFence[0] &&
        trimmed.replace(new RegExp(`^\\${openFence[0]}+`), '').trim() === '' &&
        trimmed.length >= openFence.length
      ) {
        openFence = null;
      }
      continue;
    }

    if (!openFence && trimmed === '$$') {
      displayMathCount += 1;
    }
  }

  if (openFence) {
    text = `${text}\n${openFence}`;
  } else if (displayMathCount % 2 === 1) {
    text = `${text}\n$$`;
  }

  return text;
}

type PreviewArtifactLang = 'html' | 'svg' | 'markdown' | 'mermaid' | 'jsx' | 'tsx';

const ARTIFACT_LANG_MAP: Record<string, PreviewArtifactLang> = {
  html: 'html',
  htm: 'html',
  svg: 'svg',
  markdown: 'markdown',
  md: 'markdown',
  mermaid: 'mermaid',
  jsx: 'jsx',
  tsx: 'tsx',
};

const PREVIEW_TITLES: Record<PreviewArtifactLang, string> = {
  html: 'HTML Preview',
  svg: 'SVG Graphic',
  markdown: 'Markdown Document',
  mermaid: 'Mermaid Diagram',
  jsx: 'React JSX Preview',
  tsx: 'React TSX Preview',
};

const EXT_BY_LANG: Record<string, string> = {
  typescript: 'ts',
  ts: 'ts',
  tsx: 'tsx',
  javascript: 'js',
  js: 'js',
  jsx: 'jsx',
  python: 'py',
  py: 'py',
  json: 'json',
  html: 'html',
  htm: 'html',
  css: 'css',
  svg: 'svg',
  markdown: 'md',
  md: 'md',
  mermaid: 'mmd',
  bash: 'sh',
  sh: 'sh',
  sql: 'sql',
  yaml: 'yml',
  yml: 'yml',
};

function inferPathFromContext(
  precedingText: string,
  code: string,
  lang: string,
  index: number,
): string | null {
  // Check first line comment inside block: `// src/foo.ts`, `# script.py`, `<!-- index.html -->`, `/* styles.css */`
  const firstLine = (code.split(/\r?\n/, 1)[0] ?? '').trim();
  const innerHint =
    /^(?:\/\/|#|\/\*|<!--)\s*(?:file:\s*)?([a-zA-Z0-9_./-]+\.[a-zA-Z0-9]{1,8})\s*(?:\*\/|-->)?$/i.exec(
      firstLine,
    );
  if (innerHint?.[1] && innerHint[1].includes('.')) {
    return innerHint[1];
  }

  // Check last 2 non-empty lines before the fence for `**path/to/file.ext**` or `` `path/to/file.ext` `` or `### path/to/file.ext`
  const prevLines = precedingText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-2);

  for (let i = prevLines.length - 1; i >= 0; i--) {
    const line = prevLines[i]!;
    const pathMatch =
      /(?:`|\*\*|###\s+|File:\s*)([a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*\.[a-zA-Z0-9]{1,8})(?:`|\*\*|:|\b)/i.exec(
        line,
      );
    if (pathMatch?.[1]) {
      return pathMatch[1];
    }
  }

  // Only invent fallback extension if grouping multiple files
  const ext = EXT_BY_LANG[lang] ?? 'txt';
  return `file-${index + 1}.${ext}`;
}

export function normalizeStructuredDeliverables(raw: unknown): ArtifactProjectFile[] {
  if (!Array.isArray(raw)) return [];
  const files: ArtifactProjectFile[] = [];
  const seen = new Set<string>();
  raw.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const d = item as Record<string, unknown>;
    const lang = typeof d.language === 'string' && d.language.trim() ? d.language.trim().toLowerCase() : 'ts';
    const rawCode = typeof d.code === 'string' ? d.code : typeof d.content === 'string' ? d.content : '';
    if (!rawCode.trim()) return;
    let rawName =
      typeof d.path === 'string' && d.path.trim()
        ? d.path.trim()
        : typeof d.title === 'string' && d.title.trim()
          ? d.title.trim().replace(/[^a-zA-Z0-9_./-]+/g, '-').replace(/^-|-$/g, '').toLowerCase()
          : `deliverable-${idx + 1}`;
    if (!rawName.includes('.')) {
      const ext = EXT_BY_LANG[lang] ?? 'txt';
      rawName = `${rawName}.${ext}`;
    }
    if (!seen.has(rawName)) {
      seen.add(rawName);
      files.push({
        path: rawName,
        language: lang,
        code: rawCode,
      });
    }
  });
  return files;
}

export function extractDeliverablesFromTrace(trace?: AgentRunTrace): ArtifactProjectFile[] {
  if (!trace) return [];
  const files: ArtifactProjectFile[] = [];
  const seen = new Set<string>();
  for (const step of trace.steps) {
    if (!step.structuredOutput || typeof step.structuredOutput !== 'object') continue;
    const obj = step.structuredOutput as Record<string, unknown>;
    for (const f of normalizeStructuredDeliverables(obj.deliverables)) {
      if (!seen.has(f.path)) {
        seen.add(f.path);
        files.push(f);
      }
    }
  }
  return files;
}

/**
 * Detects if a message contains a previewable HTML, SVG, Mermaid diagram, React JSX/TSX,
 * large Markdown block, or a multi-file deliverable bundle for the Canvas side panel.
 */
export function extractLargeArtifact(
  markdown: string,
  messageId: string,
  agentTrace?: AgentRunTrace,
): ArtifactPreview | null {
  const traceFiles = extractDeliverablesFromTrace(agentTrace);

  const fenceRegex = /```([a-zA-Z0-9_-]+)?[ \t]*\r?\n([\s\S]*?)```/g;
  const parsedBlocks: Array<{
    rawLang: string;
    mappedPreview?: PreviewArtifactLang;
    code: string;
    inferredPath: string;
    hasExplicitPath: boolean;
  }> = [];

  if (markdown) {
    let match: RegExpExecArray | null;
    while ((match = fenceRegex.exec(markdown)) !== null) {
      const rawLang = (match[1] ?? '').trim().toLowerCase() || 'text';
      const code = (match[2] ?? '').trim();
      const lineCount = code.split(/\r?\n/).length;
      if (code.length < 16 && lineCount < 2) continue;

      const beforeSlice = markdown.slice(Math.max(0, match.index - 220), match.index);
      const inferred = inferPathFromContext(beforeSlice, code, rawLang, parsedBlocks.length);
      const fallbackName = `file-${parsedBlocks.length + 1}.${EXT_BY_LANG[rawLang] ?? 'txt'}`;
      parsedBlocks.push({
        rawLang,
        mappedPreview: ARTIFACT_LANG_MAP[rawLang],
        code,
        inferredPath: inferred ?? fallbackName,
        hasExplicitPath: Boolean(inferred && inferred !== fallbackName),
      });
    }
  }

  const allFiles: ArtifactProjectFile[] = [];
  const seenPaths = new Set<string>();
  for (const tf of traceFiles) {
    seenPaths.add(tf.path);
    allFiles.push(tf);
  }
  for (const blk of parsedBlocks) {
    if (blk.hasExplicitPath && !seenPaths.has(blk.inferredPath)) {
      seenPaths.add(blk.inferredPath);
      allFiles.push({
        path: blk.inferredPath,
        language: blk.rawLang,
        code: blk.code,
      });
    } else if (traceFiles.length === 0 && parsedBlocks.length >= 2 && (blk.code.length >= 40 || blk.code.split(/\r?\n/).length >= 3)) {
      let unique = blk.inferredPath;
      if (seenPaths.has(unique)) {
        unique = `${parsedBlocks.indexOf(blk) + 1}-${unique}`;
      }
      seenPaths.add(unique);
      allFiles.push({
        path: unique,
        language: blk.rawLang,
        code: blk.code,
      });
    }
  }

  // Pick single best previewable block
  let bestPreview: ArtifactPreview | null = null;
  for (const blk of parsedBlocks) {
    if (!blk.mappedPreview) continue;
    const lineCount = blk.code.split(/\r?\n/).length;
    const minChars =
      blk.mappedPreview === 'mermaid'
        ? 16
        : blk.mappedPreview === 'svg'
          ? 32
          : blk.mappedPreview === 'jsx' || blk.mappedPreview === 'tsx'
            ? 36
            : blk.mappedPreview === 'html'
              ? 40
              : 120;
    const minLines = blk.mappedPreview === 'mermaid' ? 2 : 5;
    if (blk.code.length < minChars && lineCount < minLines) continue;

    if (!bestPreview || blk.code.length > bestPreview.code.length) {
      bestPreview = {
        id: `${messageId}-${blk.mappedPreview}`,
        language: blk.mappedPreview,
        title: PREVIEW_TITLES[blk.mappedPreview],
        code: blk.code,
        sourceMessageId: messageId,
      };
    }
  }

  // Prefer multi-file bundle when we have >= 2 files (e.g., [mock:multifile] or Coder deliverables),
  // UNLESS there is only a single standalone HTML/SVG/Mermaid/JSX artifact.
  if (allFiles.length >= 2) {
    const primary = allFiles[0]!;
    return {
      id: `${messageId}-multi`,
      language: 'multi',
      title: `Project Bundle (${allFiles.length} files)`,
      code: bestPreview?.code ?? primary.code,
      files: allFiles,
      activeFilePath:
        allFiles.find((f) => ['html', 'htm', 'jsx', 'tsx', 'mermaid', 'svg'].includes(f.language))?.path ??
        primary.path,
      sourceMessageId: messageId,
    };
  }

  return bestPreview;
}

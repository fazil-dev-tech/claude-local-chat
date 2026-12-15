import type { ArtifactPreview } from '../types/chat';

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

const ARTIFACT_LANG_MAP: Record<string, 'html' | 'svg' | 'markdown'> = {
  html: 'html',
  htm: 'html',
  svg: 'svg',
  markdown: 'markdown',
  md: 'markdown',
};

/**
 * Detects if a message contains a substantial fenced html / svg / markdown block
 * eligible for the Artifacts-lite side preview panel.
 */
export function extractLargeArtifact(
  markdown: string,
  messageId: string,
): ArtifactPreview | null {
  if (!markdown) return null;

  const fenceRegex = /```([a-zA-Z0-9_-]+)?[ \t]*\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  let best: ArtifactPreview | null = null;

  while ((match = fenceRegex.exec(markdown)) !== null) {
    const rawLang = (match[1] ?? '').trim().toLowerCase();
    const mappedLang = ARTIFACT_LANG_MAP[rawLang];
    if (!mappedLang) continue;

    const code = (match[2] ?? '').trim();
    const lineCount = code.split(/\r?\n/).length;
    if (code.length < 120 && lineCount < 5) continue;

    if (!best || code.length > best.code.length) {
      const label =
        mappedLang === 'html'
          ? 'HTML Preview'
          : mappedLang === 'svg'
            ? 'SVG Graphic'
            : 'Markdown Document';
      best = {
        id: `${messageId}-${mappedLang}`,
        language: mappedLang,
        title: label,
        code,
      };
    }
  }

  return best;
}

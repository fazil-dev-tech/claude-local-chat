import { sanitizeSvg } from './sanitize';

let lastTheme: string | null = null;

/**
 * Lazily renders Mermaid diagram text into sanitized SVG using securityLevel: 'strict'.
 */
export async function renderMermaidToSafeSvg(
  diagramSource: string,
  isDark = false,
): Promise<{ svg: string } | { error: string }> {
  const source = diagramSource.trim();
  if (!source) {
    return { error: 'Diagram source is empty.' };
  }

  try {
    const mod = await import('mermaid');
    const mermaid = mod.default;
    const theme = isDark ? 'dark' : 'neutral';

    if (lastTheme !== theme) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme,
        flowchart: { htmlLabels: false },
      });
      lastTheme = theme;
    }

    const renderId = `mmd_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const { svg } = await mermaid.render(renderId, source);
    return { svg: sanitizeSvg(svg) };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Failed to render Mermaid diagram.',
    };
  }
}

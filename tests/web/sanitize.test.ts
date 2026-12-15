// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  extractLargeArtifact,
  prepareStreamingMarkdown,
} from '../../web/src/lib/markdownStreaming';
import {
  buildSandboxedHtmlDocument,
  buildSandboxedSvgDocument,
  sanitizeFilename,
  sanitizeHtml,
  sanitizeSvg,
  sanitizeUrl,
} from '../../web/src/lib/sanitize';

describe('client sanitization & streaming markdown', () => {
  it('neutralizes XSS payloads in HTML, SVG, URLs, and filenames', () => {
    expect(sanitizeUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeUrl('vbscript:msgbox(1)')).toBe('');
    expect(sanitizeUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizeUrl('data:image/png;base64,iVBORw0KGgo=', true)).toContain('data:image/png');
    expect(sanitizeUrl('https://example.com/docs')).toBe('https://example.com/docs');

    const safeHtml = sanitizeHtml('<p>Hello</p><script>alert(1)</script><img src=x onerror=alert(1)>');
    expect(safeHtml).not.toContain('<script');
    expect(safeHtml).not.toContain('onerror');
    expect(safeHtml).toContain('Hello');

    const safeSvg = sanitizeSvg('<svg><script>alert(1)</script><circle onload="alert(1)" r="10"/></svg>');
    expect(safeSvg).not.toContain('<script');
    expect(safeSvg).not.toContain('onload');
    expect(safeSvg).toContain('<circle');

    const safeFile = sanitizeFilename('../../<script>evil</script>.txt');
    expect(safeFile).not.toContain('<');
    expect(safeFile).not.toContain('>');
    expect(safeFile).not.toContain('/');

    const sandboxDoc = buildSandboxedHtmlDocument('<div>Demo</div>');
    expect(sandboxDoc).toContain("default-src 'none'");
    expect(sandboxDoc).toContain('localStorage');
    expect(sandboxDoc).toContain('artifact-runtime-error');

    const svgDoc = buildSandboxedSvgDocument('<svg><rect width="10" height="10" /></svg>');
    expect(svgDoc).toContain("default-src 'none'");
  });

  it('auto-closes unclosed code fences and math blocks mid-stream and detects large artifacts', () => {
    const partialCode = 'Here is code:\n```ts\nconst x = 1;';
    expect(prepareStreamingMarkdown(partialCode, true)).toBe(`${partialCode}\n\`\`\``);
    expect(prepareStreamingMarkdown(partialCode, false)).toBe(partialCode);

    const partialMath = 'Formula:\n$$\na^2 + b^2';
    expect(prepareStreamingMarkdown(partialMath, true)).toBe(`${partialMath}\n$$`);

    const largeHtml = '```html\n' + '<div>'.repeat(30) + 'hello' + '</div>'.repeat(30) + '\n```';
    const artifact = extractLargeArtifact(largeHtml, 'msg-1');
    expect(artifact).not.toBeNull();
    expect(artifact?.language).toBe('html');
  });
});

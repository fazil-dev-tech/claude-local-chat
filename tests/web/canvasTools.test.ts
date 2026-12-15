// @vitest-environment jsdom
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { computeUnifiedDiff } from '../../web/src/lib/diff';
import { buildJsxSandboxDocument, compileJsxForSandbox } from '../../web/src/lib/jsxSandbox';
import { extractLargeArtifact } from '../../web/src/lib/markdownStreaming';
import { buildProjectZipBytes } from '../../web/src/lib/zipExport';
import type { AgentRunTrace } from '../../web/src/types/chat';

describe('Canvas, Diff, JSX Sandbox & Multi-File ZIP utilities', () => {
  it('computes accurate unified line diffs', () => {
    const before = 'line 1\nline 2\nline 3';
    const after = 'line 1\nline 2 updated\nline 3\nline 4';
    const diff = computeUnifiedDiff(before, after);

    expect(diff.truncated).toBe(false);
    expect(diff.addedCount).toBe(2);
    expect(diff.removedCount).toBe(1);
    expect(diff.lines.some((l) => l.type === 'remove' && l.line === 'line 2')).toBe(true);
    expect(diff.lines.some((l) => l.type === 'add' && l.line === 'line 4')).toBe(true);
  });

  it('packages multi-file ZIP archives safely and blocks path traversal', () => {
    const bytes = buildProjectZipBytes([
      { path: '../../etc/passwd', language: 'txt', code: 'safe-content' },
      { path: 'src/index.ts', language: 'ts', code: 'export const ok = true;\n' },
    ]);

    const unpacked = unzipSync(bytes);
    expect(Object.keys(unpacked)).toEqual(['etc/passwd', 'src/index.ts']);
    expect(strFromU8(unpacked['src/index.ts']!)).toBe('export const ok = true;\n');
    expect(strFromU8(unpacked['etc/passwd']!)).toBe('safe-content');
  });

  it('compiles React JSX/TSX via sucrase without eval() and handles syntax errors safely', () => {
    const jsx = `import { useState } from 'react';
export default function App() {
  const [n, setN] = useState(0);
  return <button onClick={() => setN(n + 1)}>{n}</button>;
}`;
    const ok = compileJsxForSandbox(jsx, 'jsx');
    expect(ok.error).toBeUndefined();
    expect(ok.compiledJs).toContain('React.createElement');

    const bad = compileJsxForSandbox('export default function App() { return <div>;', 'jsx');
    expect(bad.error).toBeTruthy();

    const doc = buildJsxSandboxDocument(jsx, 'window.__SANDBOX_REACT__={};window.__SANDBOX_REACT_DOM__={};', 'jsx');
    expect(doc.compileError).toBeUndefined();
    expect(doc.html).toContain("default-src 'none'");
  });

  it('extracts multi-file bundles, Mermaid, JSX, and coder agentTrace deliverables', () => {
    const multiMd = [
      '**src/math.ts**',
      '```ts',
      'export function add(a: number, b: number): number {',
      '  return a + b;',
      '}',
      '```',
      '',
      '**tests/math.test.ts**',
      '```ts',
      "import { add } from '../src/math';",
      'console.log(add(2, 3));',
      '```',
    ].join('\n');

    const bundle = extractLargeArtifact(multiMd, 'm-1');
    expect(bundle?.language).toBe('multi');
    expect(bundle?.files).toHaveLength(2);
    expect(bundle?.files?.map((f) => f.path)).toEqual(['src/math.ts', 'tests/math.test.ts']);

    const trace: AgentRunTrace = {
      runId: 'r-1',
      mode: 'pipeline',
      planNodes: [],
      steps: [
        {
          nodeId: 'c1',
          agentId: 'coder',
          role: 'Coder',
          modelId: 'model-a',
          keyId: 'k1',
          status: 'done',
          structuredOutput: {
            deliverables: [
              { path: 'index.html', language: 'html', code: '<h1>Hi</h1>' },
              { path: 'app.ts', language: 'ts', code: 'console.log(1);' },
            ],
          },
        },
      ],
    };

    const traceBundle = extractLargeArtifact('Summary only.', 'm-2', trace);
    expect(traceBundle?.language).toBe('multi');
    expect(traceBundle?.files?.map((f) => f.path)).toEqual(['index.html', 'app.ts']);

    const mermaidArt = extractLargeArtifact('```mermaid\nflowchart TD\n  A --> B\n```', 'm-3');
    expect(mermaidArt?.language).toBe('mermaid');
  });
});

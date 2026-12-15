import type { ChatMessage, ModelConfig, StreamEvent } from './types.js';

function sleepAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function getLastUserText(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg?.role === 'user') {
      return msg.content
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join('\n');
    }
  }
  return '';
}

function countImages(messages: ChatMessage[]): number {
  let count = 0;
  for (const msg of messages) {
    for (const part of msg.content) {
      if (part.type === 'image') count++;
    }
  }
  return count;
}

function chunkString(text: string, size: number): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) {
    chunks.push(text.slice(i, i + size));
  }
  return chunks;
}

function getActiveMockDirective(prompt: string): string | null {
  const matches = [...prompt.toLowerCase().matchAll(/\[mock:([a-z0-9-]+)\]/g)];
  if (matches.length === 0) return null;
  return matches[matches.length - 1]![1] ?? null;
}

function buildCannedResponse(
  config: ModelConfig,
  prompt: string,
  directive: string | null,
  imageCount: number,
  system?: string,
): string {
  const lower = prompt.toLowerCase();

  // Structured agent role responses for MOCK=1 multi-agent testing
  if (system?.includes('[AGENT_ROLE:router]')) {
    const complexHint =
      lower.includes('architecture') ||
      lower.includes('build') ||
      lower.includes('compare') ||
      lower.includes('design') ||
      lower.includes('multi') ||
      prompt.length > 140;
    const needsImageGen = lower.includes('generate image') || lower.includes('draw ');
    return JSON.stringify({
      complexity: complexHint ? 'complex' : 'simple',
      recommendedMode: directive === 'auto-parallel' || complexHint ? 'parallel' : 'single',
      needsVision: imageCount > 0,
      needsImageGen,
      reasoning: complexHint
        ? 'Task benefits from parallel decomposition across specialist agents.'
        : 'Straightforward request handled best by a single strong model.',
    });
  }

  if (system?.includes('[AGENT_ROLE:planner]')) {
    return JSON.stringify({
      goal: prompt.slice(0, 200),
      tasks: [
        {
          id: 'research_1',
          title: 'Analyze requirements & edge cases',
          agentId: 'researcher',
          instructions: `Summarize key architectural requirements and constraints for: ${prompt.slice(0, 120)}`,
          dependsOn: [],
        },
        {
          id: 'code_1',
          title: 'Design implementation & code artifacts',
          agentId: 'coder',
          instructions: `Produce concrete implementation steps and code blocks for: ${prompt.slice(0, 120)}`,
          dependsOn: [],
        },
        {
          id: 'critic_1',
          title: 'Independent security & correctness review',
          agentId: 'critic',
          instructions: 'Audit the proposed architecture and code for edge cases or security issues.',
          dependsOn: ['research_1', 'code_1'],
        },
      ],
    });
  }

  if (system?.includes('[AGENT_ROLE:researcher]')) {
    if (lower.includes('[mock:react-tool]') && !lower.includes('tool_results')) {
      return '[TOOL:calculator {"expression":"(12 + 8) * 3"}]';
    }
    const calcVerified = lower.includes('60') ? ' Verified calculation: 60.' : '';
    return JSON.stringify({
      summary: `Research synthesis by ${config.displayName}: evaluated architecture, security boundaries, and failure modes.${calcVerified}`,
      keyFindings: [
        'Use strict schema boundaries and bounded concurrency across parallel tasks.',
        'Isolate untrusted agent/tool output before passing downstream.',
      ],
      citations: [
        {
          title: 'Reference Architecture Specification',
          url: 'https://example.com/architecture',
          snippet: 'Recommended boundaries and streaming patterns.',
        },
      ],
      openQuestions: [],
      confidence: 0.92,
    });
  }

  if (system?.includes('[AGENT_ROLE:coder]')) {
    return JSON.stringify({
      summary: `Implementation proposal from ${config.displayName}`,
      deliverables: [
        {
          title: 'Core Handler',
          language: 'ts',
          content: `export async function executeTask(input: string): Promise<string> {\n  return \`Processed by ${config.displayName}: \${input}\`;\n}`,
        },
      ],
      edgeCasesHandled: ['Timeout propagation', 'Schema validation'],
      notes: 'Ready for independent review.',
    });
  }

  if (system?.includes('[AGENT_ROLE:critic]')) {
    return JSON.stringify({
      approved: true,
      score: 9,
      issues: [],
      summary: `Independent audit by ${config.displayName} verified correctness, zero secret leaks, and bounded error handling.`,
    });
  }

  if (directive === 'artifact' || lower.includes('html artifact')) {
    return [
      `Here is a self-contained interactive HTML card generated by **${config.displayName}**:`,
      '',
      '```html',
      '<!doctype html>',
      '<html lang="en">',
      '<head>',
      '  <meta charset="utf-8" />',
      '  <style>',
      '    body { font-family: system-ui, sans-serif; margin: 0; padding: 24px; background: #faf9f6; color: #1f1e1b; }',
      '    .card { max-width: 420px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e2da; border-radius: 14px; padding: 20px; box-shadow: 0 8px 24px rgba(0,0,0,0.06); }',
      '    button { background: #c96442; color: #fff; border: 0; padding: 10px 16px; border-radius: 8px; cursor: pointer; font-weight: 600; }',
      '  </style>',
      '</head>',
      '<body>',
      '  <div class="card">',
      '    <h2 style="margin-top:0">Artifact Preview</h2>',
      '    <p>Rendered inside a strict sandboxed iframe without same-origin access.</p>',
      '    <button id="btn">Clicks: <span id="count">0</span></button>',
      '  </div>',
      '  <script>',
      '    let n = Number(localStorage.getItem("artifact_clicks") || "0");',
      '    const countEl = document.getElementById("count");',
      '    countEl.textContent = String(n);',
      '    document.getElementById("btn").addEventListener("click", () => {',
      '      n += 1;',
      '      localStorage.setItem("artifact_clicks", String(n));',
      '      countEl.textContent = localStorage.getItem("artifact_clicks") || String(n);',
      '    });',
      '  </script>',
      '</body>',
      '</html>',
      '```',
    ].join('\n');
  }

  if (directive === 'multifile') {
    return [
      `Generated a starter TypeScript project with **${config.displayName}**:`,
      '',
      'File: `src/index.ts`',
      '```ts',
      'export function greet(name: string): string {',
      '  return `Hello, ${name}!`;',
      '}',
      '```',
      '',
      'File: `src/index.html`',
      '```html',
      '<!doctype html><html><body><h1 id="mf-title">Multi-File App</h1><script>document.getElementById("mf-title").dataset.ready="1";</script></body></html>',
      '```',
    ].join('\n');
  }

  if (directive === 'jsx') {
    return [
      `Here is a live interactive React component from **${config.displayName}**:`,
      '',
      '```tsx',
      "import React, { useState } from 'react';",
      '',
      'export default function CounterWidget() {',
      '  const [count, setCount] = useState(0);',
      '  return (',
      '    <div style={{ padding: 24, fontFamily: "system-ui, sans-serif", textAlign: "center" }}>',
      '      <h2 style={{ marginBottom: 12 }}>Interactive TSX Widget</h2>',
      '      <p style={{ marginBottom: 16 }}>Count: <strong id="jsx-count">{count}</strong></p>',
      '      <button',
      '        id="jsx-inc"',
      '        onClick={() => setCount((c) => c + 1)}',
      '        style={{ background: "#c96442", color: "#fff", border: 0, borderRadius: 8, padding: "10px 18px", cursor: "pointer", fontWeight: 600 }}',
      '      >',
      '        Increment',
      '      </button>',
      '    </div>',
      '  );',
      '}',
      '```',
    ].join('\n');
  }

  if (directive === 'mermaid') {
    return [
      `Here is a Mermaid architecture diagram from **${config.displayName}**:`,
      '',
      '```mermaid',
      'flowchart LR',
      '  User[User Prompt] --> Router[Router 30B]',
      '  Router -->|Complex| Planner[Planner 550B]',
      '  Planner --> Worker1[Researcher]',
      '  Planner --> Worker2[Coder]',
      '  Worker1 --> Critic[Independent Critic]',
      '  Worker2 --> Critic',
      '  Critic --> Synth[Synthesizer]',
      '```',
    ].join('\n');
  }

  if (directive === 'svg') {
    return [
      `Here is an SVG diagram from **${config.displayName}**:`,
      '',
      '```svg',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 140" width="320" height="140">',
      '  <rect width="320" height="140" rx="16" fill="#faf5ef" stroke="#d97757" stroke-width="2" />',
      '  <circle cx="80" cy="70" r="34" fill="#d97757" opacity="0.85" />',
      '  <rect x="145" y="42" width="130" height="56" rx="10" fill="#2b2a27" />',
      '  <text x="210" y="75" text-anchor="middle" fill="#faf9f6" font-family="sans-serif" font-size="14">Local Chat UI</text>',
      '</svg>',
      '```',
    ].join('\n');
  }

  if (directive === 'xss') {
    return [
      'Testing sanitization safely:',
      '',
      '<script>window.__xssExecuted = true; alert("xss");</script>',
      '',
      '<img src="x" onerror="window.__xssExecuted = true" />',
      '',
      '[Unsafe JS Link](javascript:alert(1)) and [Safe Link](https://example.com)',
    ].join('\n');
  }

  if (directive === 'rtl') {
    return [
      'مرحباً! هذا نص عربي من اليمين إلى اليسار مع رموز تعبيرية 🎉🚀✨.',
      '',
      'שלום! בדיקת כיווניות טקסט מימין לשמאל.',
      '',
      'Mixed English + العربية + Emoji ✅🔥.',
    ].join('\n');
  }

  if (directive === 'long-line') {
    const longToken = 'superlongunbreakabletoken_'.repeat(20);
    return [
      `Long prose line test: ${longToken}`,
      '',
      '```txt',
      `CODE_${longToken}`,
      '```',
    ].join('\n');
  }

  if (directive === 'math') {
    return [
      'Here is a mathematical identity with inline math $E = mc^2$ and a block integral:',
      '',
      '$$',
      '\\int_{-\\infty}^{\\infty} e^{-x^2} \\, dx = \\sqrt{\\pi}',
      '$$',
      '',
      '| Model | Format | Context |',
      '| --- | --- | --- |',
      `| ${config.displayName} | ${config.format} | ${config.contextWindow.toLocaleString()} |`,
    ].join('\n');
  }

  if (directive === 'length') {
    return (
      `This response from **${config.displayName}** simulates hitting the maximum output token limit. ` +
      'Notice how the partial thought stops abruptly so you can click **Continue** to seamlessly request the remainder.'
    );
  }

  if (directive === 'slow') {
    return Array.from(
      { length: 18 },
      (_, idx) => `Step ${idx + 1}: Streaming token sequence steadily from ${config.displayName}.`,
    ).join(' ');
  }

  const snippet = prompt.replace(/\[mock:[^\]]+\]/gi, '').trim().slice(0, 140);
  const imageNote =
    imageCount > 0
      ? `\n\n> Received **${imageCount}** attached image${imageCount === 1 ? '' : 's'} and processed ${imageCount === 1 ? 'it' : 'them'} successfully.`
      : '';

  return [
    `**${config.displayName}** (mock mode · \`${config.id}\`) received your message:`,
    '',
    `> ${snippet || '(empty prompt)'}${imageNote}`,
    '',
    'Here is a concise structured summary:',
    '- **Local-first**: Stateful history stays in your browser (IndexedDB/localStorage).',
    '- **Streaming**: Tokens arrive incrementally over SSE with AbortController support.',
    '',
    '```ts',
    `export function greet(model = '${config.displayName}'): string {`,
    '  return `Hello from ${model}!`;',
    '}',
    '```',
  ].join('\n');
}

export async function* streamMockProvider(
  config: ModelConfig,
  req: {
    messages: ChatMessage[];
    system?: string;
    temperature?: number;
    maxTokens?: number;
    signal: AbortSignal;
  },
): AsyncGenerator<StreamEvent, void, undefined> {
  const prompt = getLastUserText(req.messages);
  const directive = getActiveMockDirective(prompt);

  if (directive === '401' || directive === 'auth') {
    await sleepAbortable(40, req.signal);
    yield {
      type: 'error',
      code: 'AUTH',
      message: 'Mock authentication failure (401). Check your .env API key.',
      retryable: false,
    };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  if (directive === '429' || directive === 'rate-limit') {
    await sleepAbortable(40, req.signal);
    yield {
      type: 'error',
      code: 'RATE_LIMIT',
      message: 'Mock provider rate limit reached (429). Please retry shortly.',
      retryable: true,
    };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  if (directive === '500' || directive === '5xx') {
    await sleepAbortable(40, req.signal);
    yield {
      type: 'error',
      code: 'UPSTREAM_5XX',
      message: 'Mock provider returned HTTP 503 Service Unavailable.',
      retryable: true,
    };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  if (directive === 'content-filter') {
    await sleepAbortable(40, req.signal);
    yield {
      type: 'error',
      code: 'CONTENT_FILTERED',
      message: 'Mock response was blocked by the content safety filter.',
      retryable: false,
    };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  if (directive === 'timeout') {
    await sleepAbortable(40, req.signal);
    yield {
      type: 'error',
      code: 'TIMEOUT',
      message: 'Mock provider timed out while waiting for upstream response.',
      retryable: true,
    };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  yield { type: 'start', model: `${config.modelId}-mock` };

  if (directive === 'empty') {
    await sleepAbortable(30, req.signal);
    yield { type: 'done', finishReason: 'stop' };
    return;
  }

  if (directive === 'mid-error') {
    const partial = 'Starting the explanation clearly before the connection drops partway through ';
    for (const part of chunkString(partial, 12)) {
      const ok = await sleepAbortable(25, req.signal);
      if (!ok) {
        yield { type: 'done', finishReason: 'aborted' };
        return;
      }
      yield { type: 'delta', text: part };
    }
    yield {
      type: 'error',
      code: 'NETWORK',
      message: 'Connection reset mid-stream while reading upstream chunks.',
      retryable: true,
    };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  const imageCount = countImages(req.messages);
  if (directive === 'thinking') {
    yield {
      type: 'reasoning',
      text: 'Analyzing user request step-by-step before generating final structured response...',
    };
  }
  const fullText = buildCannedResponse(config, prompt, directive, imageCount, req.system);
  const isSlow = directive === 'slow';
  const chunkSize = isSlow ? 8 : 16;
  const chunks = chunkString(fullText, chunkSize);

  for (const chunk of chunks) {
    const delay = isSlow ? 45 : 10 + Math.floor(Math.random() * 18);
    const ok = await sleepAbortable(delay, req.signal);
    if (!ok) {
      yield { type: 'done', finishReason: 'aborted' };
      return;
    }
    yield { type: 'delta', text: chunk };
  }

  if (req.signal.aborted) {
    yield { type: 'done', finishReason: 'aborted' };
    return;
  }

  const approxInput = Math.max(
    12,
    Math.ceil(
      req.messages.reduce(
        (acc, m) =>
          acc +
          m.content.reduce((cAcc, p) => cAcc + (p.type === 'text' ? p.text.length : 1200), 0),
        0,
      ) / 4,
    ),
  );
  const approxOutput = Math.max(1, Math.ceil(fullText.length / 4));

  yield {
    type: 'usage',
    inputTokens: approxInput,
    outputTokens: approxOutput,
  };

  yield {
    type: 'done',
    finishReason: directive === 'length' ? 'length' : 'stop',
  };
}

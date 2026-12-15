import { describe, expect, it } from 'vitest';
import { normalizeMessages } from '../../server/src/core/normalize.js';
import {
  DEFAULT_SYSTEM_PROMPT,
  executeChatPipeline,
  fitMessagesToContextBudget,
  validateChatPayload,
  type PipelineSseEvent,
} from '../../server/src/core/pipeline.js';
import { MAX_MESSAGES, MAX_TEXT_PART_CHARS } from '../../server/src/core/validation.js';
import type { RegisteredModel } from '../../server/src/providers/index.js';
import type { ChatMessage, ProviderAdapter, StreamEvent } from '../../server/src/providers/types.js';

function makeAdapter(
  overrides: Partial<ProviderAdapter> & {
    streamFn: ProviderAdapter['stream'];
  },
): RegisteredModel {
  return {
    enabled: true,
    config: {
      slot: 'A',
      id: overrides.id ?? 'model-a',
      displayName: overrides.displayName ?? 'Model A',
      format: 'openai',
      baseUrl: 'https://example.com',
      apiKey: 'test-key',
      authType: 'bearer',
      streaming: 'sse',
      modelId: 'test-model',
      contextWindow: overrides.capabilities?.maxContextTokens ?? 1000,
      supportsImages: overrides.capabilities?.images ?? true,
    },
    adapter: {
      id: overrides.id ?? 'model-a',
      displayName: overrides.displayName ?? 'Model A',
      capabilities: overrides.capabilities ?? { images: true, maxContextTokens: 1000 },
      requiresStrictAlternation: overrides.requiresStrictAlternation,
      stream: overrides.streamFn,
    },
  };
}

describe('validation and normalization', () => {
  it('rejects empty messages, >200 messages, and >100k chars per text part', () => {
    expect(validateChatPayload({ modelId: 'model-a', messages: [] }).ok).toBe(false);

    const tooMany = Array.from({ length: MAX_MESSAGES + 1 }, () => ({
      role: 'user',
      content: [{ type: 'text', text: 'hi' }],
    }));
    expect(validateChatPayload({ modelId: 'model-a', messages: tooMany }).ok).toBe(false);

    const tooLong = {
      modelId: 'model-a',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'x'.repeat(MAX_TEXT_PART_CHARS + 1) }] },
      ],
    };
    expect(validateChatPayload(tooLong).ok).toBe(false);

    const ok100k = {
      modelId: 'model-a',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'x'.repeat(MAX_TEXT_PART_CHARS) }] },
      ],
    };
    expect(validateChatPayload(ok100k).ok).toBe(true);
  });

  it('strips null bytes, normalizes NFC, trims, drops trailing empty assistant turns, and merges consecutive roles', () => {
    const raw: ChatMessage[] = [
      { role: 'system', content: [{ type: 'text', text: '  Extra rule\0  ' }] },
      { role: 'user', content: [{ type: 'text', text: '  Cafe\u0301\0 ' }] },
      { role: 'user', content: [{ type: 'text', text: 'Second part' }] },
      { role: 'assistant', content: [{ type: 'text', text: '   ' }] },
    ];

    const strict = normalizeMessages(raw, { requiresStrictAlternation: true });
    expect(strict.extractedSystemParts).toEqual(['Extra rule']);
    expect(strict.messages).toHaveLength(1);
    expect(strict.messages[0]!.role).toBe('user');
    const txt = strict.messages[0]!.content[0]!;
    expect(txt.type).toBe('text');
    if (txt.type === 'text') {
      expect(txt.text).toBe('Café\n\nSecond part');
    }
  });
});

describe('context budgeting and pipeline', () => {
  it('trims oldest turns in pairs and keeps latest user message + system prompt', () => {
    const msgs: ChatMessage[] = [
      { role: 'user', content: [{ type: 'text', text: 'Turn 1 user ' + 'a'.repeat(900) }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Turn 1 assistant ' + 'b'.repeat(900) }] },
      { role: 'user', content: [{ type: 'text', text: 'Turn 2 user ' + 'c'.repeat(900) }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Turn 2 assistant ' + 'd'.repeat(900) }] },
      { role: 'user', content: [{ type: 'text', text: 'Latest question' }] },
    ];

    // Budget = 900 - 200 = 700 tokens. All 5 msgs ~ 930 tokens -> drops pair 1 (2 msgs, ~460 tokens), remaining ~470 <= 700
    const partial = fitMessagesToContextBudget(msgs, 'System', 900, 200);
    expect(partial.ok).toBe(true);
    expect(partial.droppedCount).toBe(2);
    expect(partial.messages).toHaveLength(3);
    expect(partial.messages[0]!.content[0]).toEqual({
      type: 'text',
      text: 'Turn 2 user ' + 'c'.repeat(900),
    });

    // Tighter budget = 550 - 150 = 400 tokens -> drops both older pairs (4 msgs), keeps latest user message
    const full = fitMessagesToContextBudget(msgs, 'System', 550, 150);
    expect(full.ok).toBe(true);
    expect(full.droppedCount).toBe(4);
    expect(full.messages).toHaveLength(1);
    expect(full.messages[0]!.content[0]).toEqual({ type: 'text', text: 'Latest question' });

    // Latest message itself exceeds available budget -> ok: false
    const impossible = fitMessagesToContextBudget(
      [{ role: 'user', content: [{ type: 'text', text: 'z'.repeat(4000) }] }],
      'System',
      500,
      100,
    );
    expect(impossible.ok).toBe(false);
  });

  it('emits notice when earlier turns are trimmed and injects default system prompt + date/model', async () => {
    let capturedSystem = '';
    const model = makeAdapter({
      capabilities: { images: true, maxContextTokens: 650 },
      async *streamFn(req) {
        capturedSystem = req.system ?? '';
        yield { type: 'start', model: 'm-a' };
        yield { type: 'delta', text: 'Answer' };
        yield { type: 'done', finishReason: 'stop' };
      },
    });

    const events: PipelineSseEvent[] = [];
    for await (const ev of executeChatPipeline(
      {
        modelId: 'model-a',
        maxTokens: 100,
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'Old turn ' + 'a'.repeat(1200) }] },
          { role: 'assistant', content: [{ type: 'text', text: 'Old reply ' + 'b'.repeat(1200) }] },
          { role: 'user', content: [{ type: 'text', text: 'Keep me' }] },
        ],
      },
      {
        getModel: () => model,
        findVisionFallback: () => undefined,
        autoDescribeImagesFallback: false,
        now: () => new Date('2026-12-15T12:00:00.000Z'),
      },
      new AbortController().signal,
      'req-1',
    )) {
      events.push(ev);
    }

    expect(events.some((e) => e.type === 'notice' && e.code === 'CONTEXT_TRIMMED')).toBe(true);
    expect(events.some((e) => e.type === 'delta' && e.text === 'Answer')).toBe(true);
    expect(capturedSystem).toContain(DEFAULT_SYSTEM_PROMPT);
    expect(capturedSystem).toContain('2026-12-15T12:00:00.000Z');
    expect(capturedSystem).toContain('Model A');
  });

  it('rejects images on non-vision model unless autoDescribeImagesFallback is enabled', async () => {
    const nonVision = makeAdapter({
      id: 'model-b',
      displayName: 'Text Only',
      capabilities: { images: false, maxContextTokens: 8000 },
      async *streamFn(req) {
        const text = req.messages[0]?.content[0];
        yield { type: 'start', model: 'text-only' };
        yield { type: 'delta', text: text?.type === 'text' ? text.text : '' };
        yield { type: 'done', finishReason: 'stop' };
      },
    });

    const vision = makeAdapter({
      id: 'model-a',
      displayName: 'Vision Helper',
      capabilities: { images: true, maxContextTokens: 8000 },
      async *streamFn() {
        yield { type: 'start', model: 'vision' };
        yield { type: 'delta', text: 'A red square' };
        yield { type: 'done', finishReason: 'stop' };
      },
    });

    const req = {
      modelId: 'model-b',
      messages: [
        {
          role: 'user' as const,
          content: [{ type: 'image' as const, mimeType: 'image/png' as const, dataBase64: 'AAAA' }],
        },
      ],
    };

    // Fallback OFF -> clear error
    const errEvents: PipelineSseEvent[] = [];
    for await (const ev of executeChatPipeline(
      req,
      {
        getModel: () => nonVision,
        findVisionFallback: () => vision,
        autoDescribeImagesFallback: false,
      },
      new AbortController().signal,
      'req-2',
    )) {
      errEvents.push(ev);
    }
    expect(errEvents[0]).toMatchObject({ type: 'error', code: 'BAD_REQUEST' });

    // Fallback ON -> auto-describes and notices
    const okEvents: PipelineSseEvent[] = [];
    for await (const ev of executeChatPipeline(
      req,
      {
        getModel: () => nonVision,
        findVisionFallback: () => vision,
        autoDescribeImagesFallback: true,
      },
      new AbortController().signal,
      'req-3',
    )) {
      okEvents.push(ev);
    }
    expect(okEvents.some((e) => e.type === 'notice' && e.code === 'IMAGES_AUTO_DESCRIBED')).toBe(true);
    expect(okEvents.some((e) => e.type === 'delta' && e.text.includes('A red square'))).toBe(true);
  });

  it('retries once before first token on 429/5xx and never retries after tokens were emitted', async () => {
    let preTokenCalls = 0;
    const retryPreTokenModel = makeAdapter({
      async *streamFn() {
        preTokenCalls += 1;
        if (preTokenCalls === 1) {
          yield { type: 'error', code: 'UPSTREAM_5XX', message: '503 temp', retryable: true };
          yield { type: 'done', finishReason: 'error' };
          return;
        }
        yield { type: 'start', model: 'm-a' };
        yield { type: 'delta', text: 'Recovered!' };
        yield { type: 'done', finishReason: 'stop' };
      },
    });

    const recoveredEvents: PipelineSseEvent[] = [];
    for await (const ev of executeChatPipeline(
      { modelId: 'model-a', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] },
      {
        getModel: () => retryPreTokenModel,
        findVisionFallback: () => undefined,
        autoDescribeImagesFallback: false,
      },
      new AbortController().signal,
      'req-retry-ok',
    )) {
      recoveredEvents.push(ev);
    }

    expect(preTokenCalls).toBe(2);
    expect(recoveredEvents.some((e) => e.type === 'delta' && e.text === 'Recovered!')).toBe(true);

    // Mid-stream failure must NOT retry and MUST preserve partialText
    let midCalls = 0;
    const midFailModel = makeAdapter({
      async *streamFn(): AsyncIterable<StreamEvent> {
        midCalls += 1;
        yield { type: 'start', model: 'm-a' };
        yield { type: 'delta', text: 'Partial ' };
        yield { type: 'delta', text: 'output' };
        yield { type: 'error', code: 'UPSTREAM_5XX', message: '502 mid-stream', retryable: true };
        yield { type: 'done', finishReason: 'error' };
      },
    });

    const midEvents: PipelineSseEvent[] = [];
    for await (const ev of executeChatPipeline(
      { modelId: 'model-a', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] },
      {
        getModel: () => midFailModel,
        findVisionFallback: () => undefined,
        autoDescribeImagesFallback: false,
      },
      new AbortController().signal,
      'req-mid-no-retry',
    )) {
      midEvents.push(ev);
    }

    expect(midCalls).toBe(1);
    const errEv = midEvents.find((e) => e.type === 'error');
    expect(errEv).toMatchObject({
      type: 'error',
      code: 'UPSTREAM_5XX',
      partialText: 'Partial output',
    });
  });

  it('forwards reasoning events cleanly in Single mode', async () => {
    const reasoningModel = makeAdapter({
      async *streamFn(): AsyncIterable<StreamEvent> {
        yield { type: 'start', model: 'nemotron' };
        yield { type: 'reasoning', text: 'Let me think step by step. ' };
        yield { type: 'delta', text: 'Final answer.' };
        yield { type: 'done', finishReason: 'stop' };
      },
    });

    const events: PipelineSseEvent[] = [];
    for await (const ev of executeChatPipeline(
      { modelId: 'model-a', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] },
      {
        getModel: () => reasoningModel,
        findVisionFallback: () => undefined,
        autoDescribeImagesFallback: false,
      },
      new AbortController().signal,
      'req-reasoning',
    )) {
      events.push(ev);
    }

    expect(events.some((e) => e.type === 'reasoning' && e.text.includes('step by step'))).toBe(true);
    expect(events.some((e) => e.type === 'delta' && e.text === 'Final answer.')).toBe(true);
    expect(events.some((e) => e.type === 'done' && e.finishReason === 'stop')).toBe(true);
  });
});

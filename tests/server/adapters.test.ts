import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../server/src/config.js';
import { ProviderRegistry } from '../../server/src/providers/index.js';
import { createModelAAdapter } from '../../server/src/providers/modelA.js';
import { createModelBAdapter } from '../../server/src/providers/modelB.js';
import { createModelDAdapter } from '../../server/src/providers/modelD.js';
import { streamGeminiFormat } from '../../server/src/providers/formats/gemini.js';
import type { ModelConfig, StreamEvent } from '../../server/src/providers/types.js';

function sseResponse(frames: string[], status = 200): Response {
  const bytes = new TextEncoder().encode(frames.join(''));
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

const baseOpenAiConfig: ModelConfig = {
  slot: 'A',
  id: 'model-a',
  displayName: 'OpenAI Test',
  format: 'openai',
  baseUrl: 'https://api.example.com/v1',
  apiKey: 'sk-secret-openai-key-123456',
  authType: 'bearer',
  streaming: 'sse',
  modelId: 'gpt-4o',
  contextWindow: 128000,
  supportsImages: true,
};

const baseAnthropicConfig: ModelConfig = {
  slot: 'B',
  id: 'model-b',
  displayName: 'Anthropic Test',
  format: 'anthropic',
  baseUrl: 'https://api.anthropic.com/v1',
  apiKey: 'sk-ant-secret-key-123456',
  authType: 'x-api-key',
  streaming: 'sse',
  modelId: 'claude-sonnet-4-20250514',
  contextWindow: 200000,
  supportsImages: true,
};

describe('provider adapters and registry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('disables models with missing keys gracefully in ProviderRegistry without crashing', () => {
    const config = loadConfig({ PORT: '3000', MOCK: '0' });
    const registry = new ProviderRegistry(config);
    const list = registry.listPublic(false);

    expect(list).toHaveLength(4);
    expect(list.map((m) => m.displayName)).toEqual([
      'Fast Chat & Code',
      'Deep Reasoning & Architect',
      'Vision & Review',
      'Heavy Coding & Vision',
    ]);
    expect(list[0]!.enabled).toBe(false);
    expect(list[0]!.disabledReason).toContain('MODEL_A_API_KEY');
    expect(list[1]!.enabled).toBe(false);
    expect(list[1]!.disabledReason).toContain('MODEL_B_API_KEY');
    expect(list[2]!.enabled).toBe(false);
    expect(list[2]!.disabledReason).toContain('MODEL_C_API_KEY');
    expect(list[3]!.enabled).toBe(false);
    expect(list[3]!.disabledReason).toContain('MODEL_D_API_KEY');

    const cosmosConfig = loadConfig({
      PORT: '3000',
      MOCK: '0',
      MODEL_D_MODEL: 'nvidia/cosmos3-nano',
    });
    expect(cosmosConfig.models[3]).toMatchObject({
      id: 'model-d',
      displayName: 'Spatial World',
      roleTag: 'Spatial & Physical World',
      format: 'custom',
      streaming: 'none',
      supportsImages: false,
    });
  });

  it('modelA (OpenAI SSE) parses deltas, malformed JSON lines, usage, and [DONE]', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      sseResponse([
        ': keepalive\n\n',
        'data: {"id":"1","model":"gpt-4o","choices":[{"delta":{"content":"Hello "}}]}\n\n',
        'data: {broken-json-line\n\n',
        'data: {"id":"2","model":"gpt-4o","choices":[{"delta":{"content":"world"},"finish_reason":"stop"}]}\n\n',
        'data: {"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\n',
        'data: [DONE]\n\n',
      ]),
    );

    const adapter = createModelAAdapter(baseOpenAiConfig, { mockMode: false, timeoutMs: 5000 });
    const events: StreamEvent[] = [];
    for await (const ev of adapter.stream({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      signal: new AbortController().signal,
    })) {
      events.push(ev);
    }

    expect(events).toEqual([
      { type: 'start', model: 'gpt-4o' },
      { type: 'delta', text: 'Hello ' },
      { type: 'delta', text: 'world' },
      { type: 'usage', inputTokens: 10, outputTokens: 5 },
      { type: 'done', finishReason: 'stop' },
    ]);
  });

  it('modelA detects truncated SSE stream mid-response and maps 401/429 without leaking secrets', async () => {
    // Truncated mid-stream (no [DONE], no finish_reason)
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      sseResponse(['data: {"model":"gpt-4o","choices":[{"delta":{"content":"Half"}}]}\n\n']),
    );
    const adapter = createModelAAdapter(baseOpenAiConfig, { mockMode: false, timeoutMs: 5000 });
    const truncEvents: StreamEvent[] = [];
    for await (const ev of adapter.stream({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      signal: new AbortController().signal,
    })) {
      truncEvents.push(ev);
    }
    expect(truncEvents.some((e) => e.type === 'delta' && e.text === 'Half')).toBe(true);
    expect(truncEvents.some((e) => e.type === 'error' && e.code === 'NETWORK')).toBe(true);

    // 401 with echoed secret key must be redacted
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: { message: `Invalid key ${baseOpenAiConfig.apiKey}` } }),
        { status: 401 },
      ),
    );
    const authEvents: StreamEvent[] = [];
    for await (const ev of adapter.stream({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      signal: new AbortController().signal,
    })) {
      authEvents.push(ev);
    }
    const authErr = authEvents.find((e) => e.type === 'error');
    expect(authErr).toMatchObject({ type: 'error', code: 'AUTH', retryable: false });
    if (authErr?.type === 'error') {
      expect(authErr.message).not.toContain(baseOpenAiConfig.apiKey);
    }
  });

  it('modelB (Anthropic SSE & Gemini non-SSE) translates formats and errors cleanly', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      sseResponse([
        'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-4-20250514","usage":{"input_tokens":21}}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi there"}}\n\n',
        'event: ping\ndata: {"type":"ping"}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":9}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]),
    );

    const anthropic = createModelBAdapter(baseAnthropicConfig, { mockMode: false, timeoutMs: 5000 });
    const events: StreamEvent[] = [];
    for await (const ev of anthropic.stream({
      system: 'Be concise',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Look at this' },
            { type: 'image', mimeType: 'image/png', dataBase64: 'AAAA' },
          ],
        },
      ],
      signal: new AbortController().signal,
    })) {
      events.push(ev);
    }

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0]!;
    expect((init?.headers as Record<string, string>)['x-api-key']).toBe(baseAnthropicConfig.apiKey);
    expect(events).toEqual([
      { type: 'start', model: 'claude-sonnet-4-20250514' },
      { type: 'delta', text: 'Hi there' },
      { type: 'usage', inputTokens: 21, outputTokens: 9 },
      { type: 'done', finishReason: 'length' },
    ]);

    // Gemini non-streaming safety block test
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ candidates: [{ finishReason: 'SAFETY' }] }),
        { status: 200 },
      ),
    );
    const gemini = createModelBAdapter(
      {
        ...baseAnthropicConfig,
        format: 'gemini',
        streaming: 'none',
        modelId: 'gemini-2.5-flash',
      },
      { mockMode: false, timeoutMs: 5000 },
    );
    const geminiEvents: StreamEvent[] = [];
    for await (const ev of gemini.stream({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'test' }] }],
      signal: new AbortController().signal,
    })) {
      geminiEvents.push(ev);
    }
    expect(geminiEvents.some((e) => e.type === 'error' && e.code === 'CONTENT_FILTERED')).toBe(
      true,
    );
  });

  it('disables thinking params when disableThinking=true and handles Cosmos system/error cases cleanly', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        sseResponse([
          'data: {"model":"nemotron","choices":[{"delta":{"content":"{\\"ok\\":true}"},"finish_reason":"stop"}]}\n\n',
          'data: [DONE]\n\n',
        ]),
      );

    const thinkingAdapter = createModelAAdapter(
      {
        ...baseOpenAiConfig,
        extraBody: {
          top_p: 0.95,
          chat_template_kwargs: { enable_thinking: true },
          reasoning_budget: 16384,
        },
      },
      { mockMode: false, timeoutMs: 5000 },
    );

    const jsonEvents: StreamEvent[] = [];
    for await (const ev of thinkingAdapter.stream({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Return JSON' }] }],
      signal: new AbortController().signal,
      disableThinking: true,
    })) {
      jsonEvents.push(ev);
    }

    const reqBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body ?? '{}')) as Record<
      string,
      unknown
    >;
    expect(reqBody.reasoning_budget).toBeUndefined();
    expect(reqBody.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(reqBody.top_p).toBe(0.95);
    expect(jsonEvents.some((e) => e.type === 'delta' && e.text === '{"ok":true}')).toBe(true);

    // Cosmos custom endpoint preserves system even for multimodal array parts & catches HTTP 200 JSON errors
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: 'Spatial OK' } }] }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Model overloaded' } }), { status: 200 }),
      );

    const cosmos = createModelDAdapter(
      {
        ...baseOpenAiConfig,
        slot: 'D',
        id: 'model-d',
        format: 'custom',
        streaming: 'none',
        baseUrl: 'https://ai.api.nvidia.com/v1/cosmos/nvidia/cosmos3-nano',
        modelId: 'nvidia/cosmos3-nano',
      },
      { mockMode: false, timeoutMs: 5000 },
    );

    const cosmosOk: StreamEvent[] = [];
    for await (const ev of cosmos.stream({
      system: 'System rule',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Describe' },
            { type: 'image', mimeType: 'image/png', dataBase64: 'AAAA' },
          ],
        },
      ],
      signal: new AbortController().signal,
    })) {
      cosmosOk.push(ev);
    }
    const cosmosPayload = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body ?? '{}')) as {
      messages: Array<{ content: Array<{ type: string; text?: string }> }>;
    };
    expect(cosmosPayload.messages[0]?.content[0]).toEqual({ type: 'text', text: 'System rule' });
    expect(cosmosOk.some((e) => e.type === 'delta' && e.text === 'Spatial OK')).toBe(true);

    const cosmosErr: StreamEvent[] = [];
    for await (const ev of cosmos.stream({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Fail' }] }],
      signal: new AbortController().signal,
    })) {
      cosmosErr.push(ev);
    }
    expect(cosmosErr.some((e) => e.type === 'error' && e.code === 'UPSTREAM_5XX')).toBe(true);
  });

  it('extracts reasoning events from Anthropic thinking_delta and Gemini thought parts', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      sseResponse([
        'event: message_start\n',
        'data: {"type":"message_start","message":{"model":"claude-sonnet-4-20250514","usage":{"input_tokens":12}}}\n\n',
        'event: content_block_delta\n',
        'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"Checking edge cases..."}}\n\n',
        'event: content_block_delta\n',
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Final answer"}}\n\n',
        'event: message_delta\n',
        'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":4}}\n\n',
        'event: message_stop\n',
        'data: {"type":"message_stop"}\n\n',
      ]),
    );

    const anth = createModelBAdapter(baseAnthropicConfig, { mockMode: false, timeoutMs: 5000 });
    const anthEvents: StreamEvent[] = [];
    for await (const ev of anth.stream({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Reason' }] }],
      signal: new AbortController().signal,
    })) {
      anthEvents.push(ev);
    }

    expect(anthEvents).toContainEqual({ type: 'reasoning', text: 'Checking edge cases...' });
    expect(anthEvents).toContainEqual({ type: 'delta', text: 'Final answer' });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      sseResponse([
        'data: {"candidates":[{"content":{"parts":[{"text":"Step 1 analysis","thought":true},{"text":"Visible answer"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":8,"candidatesTokenCount":6}}\n\n',
      ]),
    );

    const gemEvents: StreamEvent[] = [];
    for await (const ev of streamGeminiFormat(
      {
        slot: 'C',
        id: 'model-c',
        displayName: 'Gemini Thinking',
        format: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        apiKey: 'AIza-mock-test-key-1234',
        authType: 'x-goog-api-key',
        streaming: 'sse',
        modelId: 'gemini-2.5-flash',
        contextWindow: 1000000,
        supportsImages: true,
      },
      {
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Analyze' }] }],
        signal: new AbortController().signal,
      },
      5000,
    )) {
      gemEvents.push(ev);
    }

    expect(gemEvents).toContainEqual({ type: 'reasoning', text: 'Step 1 analysis' });
    expect(gemEvents).toContainEqual({ type: 'delta', text: 'Visible answer' });
    expect(gemEvents[gemEvents.length - 1]).toEqual({ type: 'done', finishReason: 'stop' });
  });

  it('enforces depth modes cleanly on NIM OpenAI endpoints without leaking vendor fields to vanilla OpenAI', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() =>
        Promise.resolve(
          sseResponse([
            'data: {"model":"nim","choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n',
            'data: [DONE]\n\n',
          ]),
        ),
      );

    const nimModel = createModelAAdapter(
      {
        ...baseOpenAiConfig,
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        extraBody: { top_p: 0.95, chat_template_kwargs: { enable_thinking: true }, reasoning_budget: 16384 },
      },
      { mockMode: false, timeoutMs: 5000 },
    );

    for await (const _ of nimModel.stream({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      signal: new AbortController().signal,
      depth: 'fast',
    })) {
      void _;
    }
    const fastBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body ?? '{}')) as Record<string, unknown>;
    expect(fastBody.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(fastBody.reasoning_budget).toBeUndefined();

    for await (const _ of nimModel.stream({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      signal: new AbortController().signal,
      depth: 'balanced',
      maxTokens: 4096,
    })) {
      void _;
    }
    const balancedBody = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body ?? '{}')) as Record<string, unknown>;
    expect(balancedBody.chat_template_kwargs).toEqual({ enable_thinking: true });
    expect(balancedBody.low_effort).toBeUndefined();
    expect(balancedBody.reasoning_budget).toBe(1024);

    for await (const _ of nimModel.stream({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      signal: new AbortController().signal,
      depth: 'deep',
      maxTokens: 16384,
    })) {
      void _;
    }
    const deepBody = JSON.parse(String(fetchSpy.mock.calls[2]?.[1]?.body ?? '{}')) as Record<string, unknown>;
    expect(deepBody.low_effort).toBeUndefined();
    expect(deepBody.reasoning_budget).toBe(10649);
  });
});

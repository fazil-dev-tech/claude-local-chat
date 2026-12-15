import { log } from '../logger.js';
import type { RegisteredModel } from '../providers/index.js';
import type { ChatMessage, ErrorCode, ProviderAdapter, ThinkingDepth } from '../providers/types.js';
import { cleanText, normalizeMessages } from './normalize.js';
import { isRetryableUpstreamBeforeToken, waitForBackoff } from './retry.js';
import { countConversationTokens, defaultCharTokenizer, type Tokenizer } from './tokenizer.js';
import { chatRequestSchema, type ValidatedChatRequest } from './validation.js';

export const DEFAULT_SYSTEM_PROMPT =
  'You are a helpful, honest, thoughtful assistant. Answer directly and accurately. ' +
  'Use markdown only when it aids readability; prefer prose for conversation and ' +
  'lists/tables for structured content. Put code in fenced blocks with a language tag. ' +
  'If a request is ambiguous, make a reasonable assumption and state it, or ask one ' +
  'short clarifying question. If you are unsure or lack information, say so rather ' +
  'than inventing facts. Decline clearly and briefly when a request is unsafe, and ' +
  "offer safe alternatives. Match the user's language. Be concise by default and " +
  'thorough when asked.';

export type PipelineSseEvent =
  | { type: 'start'; model: string }
  | { type: 'reasoning'; text: string }
  | { type: 'delta'; text: string }
  | { type: 'usage'; inputTokens?: number; outputTokens?: number }
  | { type: 'done'; finishReason: 'stop' | 'length' | 'error' | 'aborted' }
  | {
      type: 'error';
      code: ErrorCode;
      message: string;
      retryable: boolean;
      partialText?: string;
    }
  | {
      type: 'notice';
      code: 'CONTEXT_TRIMMED' | 'IMAGES_AUTO_DESCRIBED';
      message: string;
      droppedCount?: number;
    };

export interface PipelineDependencies {
  getModel(modelId: string): RegisteredModel | undefined;
  findVisionFallback(excludeModelId: string): RegisteredModel | undefined;
  autoDescribeImagesFallback: boolean;
  tokenizer?: Tokenizer;
  now?: () => Date;
}

export function buildSystemPrompt(
  userSystem: string | undefined,
  extractedSystemParts: string[],
  adapter: ProviderAdapter,
  now: Date,
): string {
  const base = userSystem ? cleanText(userSystem) : '';
  const rootPrompt = base.length > 0 ? base : DEFAULT_SYSTEM_PROMPT;
  const combinedParts = [rootPrompt, ...extractedSystemParts];
  combinedParts.push(
    `Current date/time: ${now.toISOString()}\nActive model: ${adapter.displayName} (${adapter.id})`,
  );
  return combinedParts.join('\n\n');
}

export interface ContextBudgetResult {
  ok: boolean;
  messages: ChatMessage[];
  droppedCount: number;
  estimatedInputTokens: number;
  maxInputBudget: number;
}

export function fitMessagesToContextBudget(
  messages: ChatMessage[],
  systemPrompt: string,
  contextWindow: number,
  requestedMaxTokens: number | undefined,
  tokenizer: Tokenizer = defaultCharTokenizer,
  requiresStrictAlternation = false,
): ContextBudgetResult {
  const defaultReserved = Math.min(4096, Math.floor(contextWindow * 0.25));
  const reservedOutput = Math.min(
    requestedMaxTokens ?? defaultReserved,
    Math.floor(contextWindow * 0.5),
  );
  const maxInputBudget = Math.max(256, contextWindow - reservedOutput);

  const working = [...messages];
  let droppedCount = 0;

  while (working.length > 1) {
    const tokens = countConversationTokens(working, systemPrompt, tokenizer);
    if (tokens <= maxInputBudget) {
      return {
        ok: true,
        messages: working,
        droppedCount,
        estimatedInputTokens: tokens,
        maxInputBudget,
      };
    }

    // Prefer dropping oldest (user + assistant) turn pair while always preserving latest message
    if (
      working.length > 2 &&
      working[0]?.role === 'user' &&
      working[1]?.role === 'assistant'
    ) {
      working.splice(0, 2);
      droppedCount += 2;
    } else {
      working.shift();
      droppedCount += 1;
    }

    if (requiresStrictAlternation) {
      while (working.length > 1 && working[0]?.role === 'assistant') {
        working.shift();
        droppedCount += 1;
      }
    }
  }

  const finalTokens = countConversationTokens(working, systemPrompt, tokenizer);
  return {
    ok: finalTokens <= maxInputBudget,
    messages: working,
    droppedCount,
    estimatedInputTokens: finalTokens,
    maxInputBudget,
  };
}

async function describeImagesWithModel(
  visionAdapter: ProviderAdapter,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<{ ok: true; messages: ChatMessage[] } | { ok: false; error: string }> {
  const updated: ChatMessage[] = [];

  for (const msg of messages) {
    const hasImages = msg.content.some((p) => p.type === 'image');
    if (!hasImages) {
      updated.push(msg);
      continue;
    }

    const newParts: ChatMessage['content'] = [];
    for (const part of msg.content) {
      if (part.type === 'text') {
        newParts.push(part);
        continue;
      }

      let description = '';
      let errMsg = '';
      for await (const ev of visionAdapter.stream({
        system: 'Concisely and accurately describe the provided image for another assistant.',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Describe this image clearly and objectively.' },
              part,
            ],
          },
        ],
        maxTokens: 400,
        temperature: 0.2,
        disableThinking: true,
        depth: 'fast',
        signal,
      })) {
        if (ev.type === 'delta') description += ev.text;
        if (ev.type === 'error') errMsg = ev.message;
      }

      if (!description.trim()) {
        return {
          ok: false,
          error: errMsg || 'Unable to generate image description fallback.',
        };
      }
      newParts.push({
        type: 'text',
        text: `[Image described by ${visionAdapter.displayName}: ${description.trim()}]`,
      });
    }

    updated.push({ role: msg.role, content: newParts });
  }

  return { ok: true, messages: updated };
}

export function validateChatPayload(rawBody: unknown):
  | { ok: true; data: ValidatedChatRequest }
  | { ok: false; message: string; details?: unknown } {
  const parsed = chatRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return {
      ok: false,
      message: firstIssue?.message || 'Invalid chat request payload.',
      details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }
  return { ok: true, data: parsed.data };
}

export type PipelineChatInput = Omit<ValidatedChatRequest, 'mode' | 'depth'> & {
  mode?: ValidatedChatRequest['mode'];
  depth?: ThinkingDepth;
};

export async function* executeChatPipeline(
  input: PipelineChatInput,
  deps: PipelineDependencies,
  signal: AbortSignal,
  requestId: string,
): AsyncGenerator<PipelineSseEvent, void, undefined> {
  const registered = deps.getModel(input.modelId);
  if (!registered) {
    yield {
      type: 'error',
      code: 'BAD_REQUEST',
      message: `Unknown model "${input.modelId}".`,
      retryable: false,
    };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  if (!registered.enabled) {
    yield {
      type: 'error',
      code: 'AUTH',
      message: registered.disabledReason || `Model "${registered.adapter.displayName}" is disabled.`,
      retryable: false,
    };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  const adapter = registered.adapter;
  const tokenizer = deps.tokenizer ?? defaultCharTokenizer;
  const now = (deps.now ?? (() => new Date()))();

  // Step 2: Normalize messages
  const normalized = normalizeMessages(input.messages, {
    requiresStrictAlternation: adapter.requiresStrictAlternation,
  });

  if (normalized.messages.length === 0) {
    yield {
      type: 'error',
      code: 'BAD_REQUEST',
      message: 'Message content cannot be empty.',
      retryable: false,
    };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  let workingMessages = normalized.messages;

  // Step 3: Capability check (images)
  const containsImages = workingMessages.some((m) => m.content.some((p) => p.type === 'image'));
  if (containsImages && !adapter.capabilities.images) {
    const fallbackModel = deps.autoDescribeImagesFallback
      ? deps.findVisionFallback(adapter.id)
      : undefined;

    if (fallbackModel) {
      const described = await describeImagesWithModel(fallbackModel.adapter, workingMessages, signal);
      if (signal.aborted) {
        yield { type: 'done', finishReason: 'aborted' };
        return;
      }
      if (!described.ok) {
        yield {
          type: 'error',
          code: 'BAD_REQUEST',
          message: `${adapter.displayName} does not support images and fallback description failed: ${described.error}`,
          retryable: false,
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }
      workingMessages = described.messages;
      yield {
        type: 'notice',
        code: 'IMAGES_AUTO_DESCRIBED',
        message: `${adapter.displayName} does not support vision; attached images were described via ${fallbackModel.adapter.displayName}.`,
      };
    } else {
      yield {
        type: 'error',
        code: 'BAD_REQUEST',
        message: `${adapter.displayName} does not support image attachments. Switch to a vision-capable model or remove the images.`,
        retryable: false,
      };
      yield { type: 'done', finishReason: 'error' };
      return;
    }
  }

  // Step 5 (constructed early so step 4 budgets against exact injected system prompt)
  const systemPrompt = buildSystemPrompt(
    input.system,
    normalized.extractedSystemParts,
    adapter,
    now,
  );

  // Step 4: Context budgeting & trimming
  const budget = fitMessagesToContextBudget(
    workingMessages,
    systemPrompt,
    adapter.capabilities.maxContextTokens,
    input.maxTokens,
    tokenizer,
    adapter.requiresStrictAlternation,
  );

  if (!budget.ok) {
    yield {
      type: 'error',
      code: 'CONTEXT_TOO_LONG',
      message: `Your latest message (~${budget.estimatedInputTokens.toLocaleString()} tokens) exceeds the available input budget (${budget.maxInputBudget.toLocaleString()} tokens) for ${adapter.displayName}.`,
      retryable: false,
    };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  if (budget.droppedCount > 0) {
    yield {
      type: 'notice',
      code: 'CONTEXT_TRIMMED',
      droppedCount: budget.droppedCount,
      message: `Dropped ${budget.droppedCount} earlier message${budget.droppedCount === 1 ? '' : 's'} to fit ${adapter.displayName}'s ${adapter.capabilities.maxContextTokens.toLocaleString()}-token context window.`,
    };
  }

  // Step 6 & 7: Dispatch to adapter with once-only retry BEFORE first token on 429/5xx
  let attempt = 0;
  let emittedStart = false;
  let emittedReasoning = false;
  let emittedDelta = false;
  let accumulatedText = '';

  while (attempt <= 1) {
    let shouldRetry = false;

    for await (const ev of adapter.stream({
      messages: budget.messages,
      system: systemPrompt,
      temperature: input.temperature,
      maxTokens: input.maxTokens,
      depth: input.depth,
      signal,
    })) {
      if (signal.aborted) {
        yield { type: 'done', finishReason: 'aborted' };
        return;
      }

      if (ev.type === 'start') {
        if (!emittedStart) {
          emittedStart = true;
          yield ev;
        }
        continue;
      }

      if (ev.type === 'reasoning') {
        emittedReasoning = true;
        yield ev;
        continue;
      }

      if (ev.type === 'delta') {
        emittedDelta = true;
        accumulatedText += ev.text;
        yield ev;
        continue;
      }

      if (ev.type === 'usage') {
        yield ev;
        continue;
      }

      if (ev.type === 'error') {
        if (
          !emittedDelta &&
          !emittedReasoning &&
          attempt === 0 &&
          isRetryableUpstreamBeforeToken(ev.code)
        ) {
          log('warn', `Retrying ${adapter.id} before first token after ${ev.code}`, {
            requestId,
          });
          shouldRetry = true;
          break;
        }

        yield {
          type: 'error',
          code: ev.code,
          message: ev.message,
          retryable: ev.retryable,
          ...(accumulatedText.length > 0 ? { partialText: accumulatedText } : {}),
        };
        yield { type: 'done', finishReason: 'error' };
        return;
      }

      if (ev.type === 'done') {
        if (!shouldRetry) {
          if (emittedReasoning && !emittedDelta && ev.finishReason === 'length') {
            yield {
              type: 'delta',
              text: '> **Thinking token limit reached.** Increase Max Output Tokens in Settings or switch **Depth** to **Fast** / **Balanced** for an immediate answer.',
            };
          }
          yield ev;
          return;
        }
      }
    }

    if (shouldRetry) {
      const okToRetry = await waitForBackoff(attempt, signal);
      if (!okToRetry) {
        yield { type: 'done', finishReason: 'aborted' };
        return;
      }
      attempt += 1;
      continue;
    }

    break;
  }
}

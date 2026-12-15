import { streamCustomFormat } from './custom.js';
import { streamAnthropicFormat } from './formats/anthropic.js';
import { streamGeminiFormat } from './formats/gemini.js';
import { streamOpenAiFormat } from './formats/openai.js';
import { streamMockProvider } from './mock.js';
import type { ModelConfig, ProviderAdapter, ProviderStreamRequest, StreamEvent } from './types.js';

export function createModelCAdapter(
  config: ModelConfig,
  options: { mockMode: boolean; timeoutMs: number },
): ProviderAdapter {
  const requiresStrictAlternation = config.format === 'anthropic' || config.format === 'gemini';

  return {
    id: config.id,
    displayName: config.displayName,
    capabilities: {
      images: config.supportsImages,
      maxContextTokens: config.contextWindow,
    },
    requiresStrictAlternation,
    async *stream(req: ProviderStreamRequest): AsyncIterable<StreamEvent> {
      if (options.mockMode) {
        yield* streamMockProvider(config, req);
        return;
      }

      switch (config.format) {
        case 'openai':
          yield* streamOpenAiFormat(config, req, options.timeoutMs);
          break;
        case 'anthropic':
          yield* streamAnthropicFormat(config, req, options.timeoutMs);
          break;
        case 'gemini':
          yield* streamGeminiFormat(config, req, options.timeoutMs);
          break;
        case 'custom':
          yield* streamCustomFormat(config, req, options.timeoutMs);
          break;
      }
    },
  };
}

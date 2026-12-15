import type { AppConfig } from '../config.js';
import { createModelAAdapter } from './modelA.js';
import { createModelBAdapter } from './modelB.js';
import { createModelCAdapter } from './modelC.js';
import { createModelDAdapter } from './modelD.js';
import type { ImageGenConfig, ModelConfig, ProviderAdapter, PublicModelInfo } from './types.js';

export interface RegisteredModel {
  config: ModelConfig;
  adapter: ProviderAdapter;
  enabled: boolean;
  disabledReason?: string;
}

export class ProviderRegistry {
  private readonly models = new Map<string, RegisteredModel>();
  private readonly ordered: RegisteredModel[] = [];
  private readonly imageGenConfigs: ImageGenConfig[];

  constructor(config: AppConfig) {
    this.imageGenConfigs = [...config.imageGenModels];

    for (const modelConfig of config.models) {
      let adapter: ProviderAdapter;
      switch (modelConfig.slot) {
        case 'A':
          adapter = createModelAAdapter(modelConfig, {
            mockMode: config.mockMode,
            timeoutMs: config.upstreamTimeoutMs,
          });
          break;
        case 'B':
          adapter = createModelBAdapter(modelConfig, {
            mockMode: config.mockMode,
            timeoutMs: config.upstreamTimeoutMs,
          });
          break;
        case 'C':
          adapter = createModelCAdapter(modelConfig, {
            mockMode: config.mockMode,
            timeoutMs: config.upstreamTimeoutMs,
          });
          break;
        case 'D':
          adapter = createModelDAdapter(modelConfig, {
            mockMode: config.mockMode,
            timeoutMs: config.upstreamTimeoutMs,
          });
          break;
      }

      const keyCount = modelConfig.apiKeys?.length ?? (modelConfig.apiKey.trim() ? 1 : 0);
      const enabled = config.mockMode || keyCount > 0;
      const disabledReason = enabled
        ? undefined
        : `Missing MODEL_${modelConfig.slot}_API_KEY in server .env (or enable MOCK=1 for local testing).`;

      const entry: RegisteredModel = {
        config: modelConfig,
        adapter,
        enabled,
        disabledReason,
      };
      this.models.set(modelConfig.id, entry);
      this.ordered.push(entry);
    }
  }

  get(modelId: string): RegisteredModel | undefined {
    return this.models.get(modelId);
  }

  listAll(): RegisteredModel[] {
    return [...this.ordered];
  }

  listImageGen(): ImageGenConfig[] {
    return [...this.imageGenConfigs];
  }

  listPublic(mockMode: boolean): PublicModelInfo[] {
    return this.ordered.map((entry) => ({
      id: entry.config.id,
      displayName: mockMode ? `${entry.config.displayName} (Mock)` : entry.config.displayName,
      ...(entry.config.roleTag ? { roleTag: entry.config.roleTag } : {}),
      capabilities: {
        images: entry.config.supportsImages,
        maxContextTokens: entry.config.contextWindow,
      },
      enabled: entry.enabled,
      ...(entry.disabledReason ? { disabledReason: entry.disabledReason } : {}),
      format: mockMode ? 'mock' : entry.config.format,
      streaming: entry.config.streaming,
    }));
  }

  findVisionCapableAlternative(excludeModelId: string): RegisteredModel | undefined {
    return this.ordered.find(
      (entry) =>
        entry.config.id !== excludeModelId &&
        entry.enabled &&
        entry.adapter.capabilities.images,
    );
  }

  findPreferredTitleModel(preferredId?: string): RegisteredModel | undefined {
    if (preferredId) {
      const explicit = this.models.get(preferredId);
      if (explicit?.enabled) return explicit;
    }
    return this.ordered.find((entry) => entry.enabled);
  }
}

import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { setRegisteredSecrets } from './logger.js';
import type {
  AuthType,
  ImageGenConfig,
  ModelConfig,
  ProviderFormat,
  StreamingMode,
} from './providers/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, '../..');
export const ENV_PATH = resolve(REPO_ROOT, '.env');

let envLoaded = false;
let envFileFound = false;

export function ensureEnvLoaded(): boolean {
  if (!envLoaded) {
    envFileFound = existsSync(ENV_PATH);
    if (envFileFound) {
      dotenv.config({ path: ENV_PATH, quiet: true });
    }
    envLoaded = true;
  }
  return envFileFound;
}

export interface AgentBudgetDefaults {
  keyPoolEnabled: boolean;
  maxConcurrency: number;
  maxAgentCalls: number;
  maxTotalTokens: number;
  maxWallTimeMs: number;
  maxLoopIterations: number;
}

export interface AppConfig {
  port: number;
  nodeEnv: string;
  isProduction: boolean;
  isVercel: boolean;
  allowedHosts: string[];
  mockMode: boolean;
  envFileFound: boolean;
  rateLimitRpm: number;
  autoDescribeImagesFallback: boolean;
  titleModelId: string;
  upstreamTimeoutMs: number;
  models: ModelConfig[];
  imageGenModels: ImageGenConfig[];
  agentDefaults: AgentBudgetDefaults;
}

function parseBool(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value.trim() === '') return defaultValue;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

function parseIntSafe(
  value: string | undefined,
  defaultValue: number,
  min: number,
  max: number,
): number {
  if (!value || value.trim() === '') return defaultValue;
  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return defaultValue;
  return parsed;
}

function parseFormat(value: string | undefined, fallback: ProviderFormat): ProviderFormat {
  const normalized = value?.trim().toLowerCase();
  if (
    normalized === 'openai' ||
    normalized === 'anthropic' ||
    normalized === 'gemini' ||
    normalized === 'custom'
  ) {
    return normalized;
  }
  return fallback;
}

function parseAuthType(value: string | undefined, fallback: AuthType): AuthType {
  const normalized = value?.trim().toLowerCase();
  if (normalized === 'bearer' || normalized === 'x-api-key' || normalized === 'header') {
    return normalized;
  }
  return fallback;
}

function parseStreaming(value: string | undefined, fallback: StreamingMode): StreamingMode {
  const normalized = value?.trim().toLowerCase();
  if (normalized === 'sse' || normalized === 'none') {
    return normalized;
  }
  return fallback;
}

function parseExtraBody(
  raw: string | undefined,
  fallback?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!raw || !raw.trim()) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore malformed JSON extraBody and keep fallback
  }
  return fallback;
}

function parseKeyPool(
  singleKey: string | undefined,
  poolKeys: string | undefined,
): {
  primary: string;
  all: string[];
} {
  const seen = new Set<string>();
  const add = (val: string | undefined) => {
    if (!val) return;
    for (const part of val.split(',')) {
      const clean = part.trim();
      if (clean && !seen.has(clean)) seen.add(clean);
    }
  };
  add(singleKey);
  add(poolKeys);
  const all = Array.from(seen);
  return {
    primary: all[0] ?? '',
    all,
  };
}

function envStr(env: NodeJS.ProcessEnv, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = env[k];
    if (v !== undefined && v.trim() !== '') return v.trim();
  }
  return undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const foundEnv = env === process.env ? ensureEnvLoaded() : existsSync(ENV_PATH);

  const keysA = parseKeyPool(
    envStr(env, 'MODEL_A_API_KEY', 'MODEL_1_API_KEY'),
    envStr(env, 'MODEL_A_API_KEYS', 'MODEL_1_API_KEYS'),
  );
  const modelA: ModelConfig = {
    slot: 'A',
    id: envStr(env, 'MODEL_A_ID', 'MODEL_1_ID') || 'model-a',
    displayName: envStr(env, 'MODEL_A_NAME', 'MODEL_1_NAME') || 'Fast Chat & Code',
    roleTag: envStr(env, 'MODEL_A_ROLE_TAG') || 'Fastest Everyday Chat, Routing & Code',
    format: parseFormat(envStr(env, 'MODEL_A_FORMAT', 'MODEL_1_FORMAT'), 'openai'),
    baseUrl:
      envStr(env, 'MODEL_A_BASE_URL', 'MODEL_1_BASE_URL') || 'https://integrate.api.nvidia.com/v1',
    apiKey: keysA.primary,
    apiKeys: keysA.all,
    authType: parseAuthType(envStr(env, 'MODEL_A_AUTH_TYPE', 'MODEL_1_AUTH_TYPE'), 'bearer'),
    authHeaderName: envStr(env, 'MODEL_A_AUTH_HEADER', 'MODEL_1_AUTH_HEADER'),
    streaming: parseStreaming(envStr(env, 'MODEL_A_STREAMING', 'MODEL_1_STREAMING'), 'sse'),
    modelId:
      envStr(env, 'MODEL_A_MODEL', 'MODEL_1_MODEL') || 'nvidia/nemotron-3.5-lightning-30b-a3b',
    contextWindow: parseIntSafe(
      envStr(env, 'MODEL_A_CONTEXT_WINDOW', 'MODEL_1_CONTEXT_WINDOW'),
      131072,
      1024,
      2000000,
    ),
    supportsImages: parseBool(
      envStr(env, 'MODEL_A_SUPPORTS_IMAGES', 'MODEL_1_SUPPORTS_IMAGES'),
      false,
    ),
    extraBody: parseExtraBody(envStr(env, 'MODEL_A_EXTRA_BODY'), {
      top_p: 0.95,
      chat_template_kwargs: { enable_thinking: true },
      reasoning_budget: 16384,
    }),
  };

  const keysB = parseKeyPool(
    envStr(env, 'MODEL_B_API_KEY', 'MODEL_2_API_KEY'),
    envStr(env, 'MODEL_B_API_KEYS', 'MODEL_2_API_KEYS'),
  );
  const modelB: ModelConfig = {
    slot: 'B',
    id: envStr(env, 'MODEL_B_ID', 'MODEL_2_ID') || 'model-b',
    displayName: envStr(env, 'MODEL_B_NAME', 'MODEL_2_NAME') || 'Deep Reasoning & Architect',
    roleTag: envStr(env, 'MODEL_B_ROLE_TAG') || 'Complex Reasoning, System Design & Synthesis',
    format: parseFormat(envStr(env, 'MODEL_B_FORMAT', 'MODEL_2_FORMAT'), 'openai'),
    baseUrl:
      envStr(env, 'MODEL_B_BASE_URL', 'MODEL_2_BASE_URL') || 'https://integrate.api.nvidia.com/v1',
    apiKey: keysB.primary,
    apiKeys: keysB.all,
    authType: parseAuthType(envStr(env, 'MODEL_B_AUTH_TYPE', 'MODEL_2_AUTH_TYPE'), 'bearer'),
    authHeaderName: envStr(env, 'MODEL_B_AUTH_HEADER', 'MODEL_2_AUTH_HEADER'),
    streaming: parseStreaming(envStr(env, 'MODEL_B_STREAMING', 'MODEL_2_STREAMING'), 'sse'),
    modelId: envStr(env, 'MODEL_B_MODEL', 'MODEL_2_MODEL') || 'nvidia/nemotron-3-ultra-550b-a55b',
    contextWindow: parseIntSafe(
      envStr(env, 'MODEL_B_CONTEXT_WINDOW', 'MODEL_2_CONTEXT_WINDOW'),
      131072,
      1024,
      2000000,
    ),
    supportsImages: parseBool(
      envStr(env, 'MODEL_B_SUPPORTS_IMAGES', 'MODEL_2_SUPPORTS_IMAGES'),
      false,
    ),
    extraBody: parseExtraBody(envStr(env, 'MODEL_B_EXTRA_BODY'), {
      top_p: 0.95,
      chat_template_kwargs: { enable_thinking: true },
    }),
  };

  const keysC = parseKeyPool(
    envStr(env, 'MODEL_C_API_KEY', 'MODEL_3_API_KEY'),
    envStr(env, 'MODEL_C_API_KEYS', 'MODEL_3_API_KEYS'),
  );
  const modelC: ModelConfig = {
    slot: 'C',
    id: envStr(env, 'MODEL_C_ID', 'MODEL_3_ID') || 'model-c',
    displayName: envStr(env, 'MODEL_C_NAME', 'MODEL_3_NAME') || 'Vision & Review',
    roleTag: envStr(env, 'MODEL_C_ROLE_TAG') || 'Images, Scanned PDFs & Independent Critique',
    format: parseFormat(envStr(env, 'MODEL_C_FORMAT', 'MODEL_3_FORMAT'), 'openai'),
    baseUrl:
      envStr(env, 'MODEL_C_BASE_URL', 'MODEL_3_BASE_URL') || 'https://integrate.api.nvidia.com/v1',
    apiKey: keysC.primary,
    apiKeys: keysC.all,
    authType: parseAuthType(envStr(env, 'MODEL_C_AUTH_TYPE', 'MODEL_3_AUTH_TYPE'), 'bearer'),
    authHeaderName: envStr(env, 'MODEL_C_AUTH_HEADER', 'MODEL_3_AUTH_HEADER'),
    streaming: parseStreaming(envStr(env, 'MODEL_C_STREAMING', 'MODEL_3_STREAMING'), 'sse'),
    modelId:
      envStr(env, 'MODEL_C_MODEL', 'MODEL_3_MODEL') ||
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    contextWindow: parseIntSafe(
      envStr(env, 'MODEL_C_CONTEXT_WINDOW', 'MODEL_3_CONTEXT_WINDOW'),
      131072,
      1024,
      2000000,
    ),
    supportsImages: parseBool(
      envStr(env, 'MODEL_C_SUPPORTS_IMAGES', 'MODEL_3_SUPPORTS_IMAGES'),
      true,
    ),
    extraBody: parseExtraBody(envStr(env, 'MODEL_C_EXTRA_BODY'), {
      top_p: 0.95,
      reasoning_budget: 16384,
    }),
  };

  const keysD = parseKeyPool(
    envStr(env, 'MODEL_D_API_KEY', 'MODEL_4_API_KEY'),
    envStr(env, 'MODEL_D_API_KEYS', 'MODEL_4_API_KEYS'),
  );
  const modelDBaseUrl =
    envStr(env, 'MODEL_D_BASE_URL', 'MODEL_4_BASE_URL') ||
    'https://integrate.api.nvidia.com/v1';
  const modelDModelId =
    envStr(env, 'MODEL_D_MODEL', 'MODEL_4_MODEL') || 'nvidia/nemotron-3.5-super-vl-120b-a12b';
  const isCosmosModelD =
    modelDModelId.toLowerCase().includes('cosmos') ||
    modelDBaseUrl.toLowerCase().includes('/cosmos/');

  const modelD: ModelConfig = {
    slot: 'D',
    id: envStr(env, 'MODEL_D_ID', 'MODEL_4_ID') || 'model-d',
    displayName:
      envStr(env, 'MODEL_D_NAME', 'MODEL_4_NAME') ||
      (isCosmosModelD ? 'Spatial World' : 'Heavy Coding & Vision'),
    roleTag:
      envStr(env, 'MODEL_D_ROLE_TAG') ||
      (isCosmosModelD
        ? 'Spatial & Physical World'
        : '120B All-Rounder Coding, Reasoning & Vision'),
    format: parseFormat(
      envStr(env, 'MODEL_D_FORMAT', 'MODEL_4_FORMAT'),
      isCosmosModelD ? 'custom' : 'openai',
    ),
    baseUrl: modelDBaseUrl,
    apiKey: keysD.primary,
    apiKeys: keysD.all,
    authType: parseAuthType(envStr(env, 'MODEL_D_AUTH_TYPE', 'MODEL_4_AUTH_TYPE'), 'bearer'),
    authHeaderName: envStr(env, 'MODEL_D_AUTH_HEADER', 'MODEL_4_AUTH_HEADER'),
    streaming: parseStreaming(
      envStr(env, 'MODEL_D_STREAMING', 'MODEL_4_STREAMING'),
      isCosmosModelD ? 'none' : 'sse',
    ),
    modelId: modelDModelId,
    contextWindow: parseIntSafe(
      envStr(env, 'MODEL_D_CONTEXT_WINDOW', 'MODEL_4_CONTEXT_WINDOW'),
      isCosmosModelD ? 32768 : 131072,
      1024,
      2000000,
    ),
    supportsImages: parseBool(
      envStr(env, 'MODEL_D_SUPPORTS_IMAGES', 'MODEL_4_SUPPORTS_IMAGES'),
      !isCosmosModelD,
    ),
    extraBody: parseExtraBody(
      envStr(env, 'MODEL_D_EXTRA_BODY'),
      isCosmosModelD
        ? undefined
        : {
            top_p: 0.95,
            chat_template_kwargs: { enable_thinking: true },
          },
    ),
  };

  const img1Keys = parseKeyPool(
    envStr(env, 'IMAGE_GEN_1_API_KEY'),
    envStr(env, 'IMAGE_GEN_1_API_KEYS'),
  );
  const img2Keys = parseKeyPool(
    envStr(env, 'IMAGE_GEN_2_API_KEY'),
    envStr(env, 'IMAGE_GEN_2_API_KEYS'),
  );

  const imageGenModels: ImageGenConfig[] = [
    {
      id: 'flux-klein',
      displayName: envStr(env, 'IMAGE_GEN_1_NAME') || 'FLUX.3 Image Klein',
      baseUrl:
        envStr(env, 'IMAGE_GEN_1_BASE_URL') ||
        'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein',
      apiKey: img1Keys.primary,
      apiKeys: img1Keys.all,
      modelId: 'black-forest-labs/flux-3-image-klein',
    },
    {
      id: 'flux-dev',
      displayName: envStr(env, 'IMAGE_GEN_2_NAME') || 'FLUX.1 Dev',
      baseUrl:
        envStr(env, 'IMAGE_GEN_2_BASE_URL') ||
        'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-dev',
      apiKey: img2Keys.primary,
      apiKeys: img2Keys.all,
      modelId: 'black-forest-labs/flux.1-dev',
    },
  ];

  const models = [modelA, modelB, modelC, modelD];

  const secrets = [
    ...models.flatMap((m) => m.apiKeys ?? (m.apiKey ? [m.apiKey] : [])),
    ...imageGenModels.flatMap((m) => m.apiKeys ?? (m.apiKey ? [m.apiKey] : [])),
  ].filter(Boolean);
  setRegisteredSecrets(secrets);

  const isVercel =
    parseBool(env.VERCEL, false) || Boolean(env.VERCEL_ENV && env.VERCEL_ENV.trim().length > 0);
  const rawHosts = [
    env.ALLOWED_HOSTS,
    env.VERCEL_URL,
    env.VERCEL_BRANCH_URL,
    env.VERCEL_PROJECT_PRODUCTION_URL,
  ]
    .filter(Boolean)
    .flatMap((entry) => String(entry).split(','))
    .map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''))
    .filter(Boolean);
  const allowedHosts = Array.from(new Set(rawHosts));

  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  return {
    port: parseIntSafe(env.PORT, 3000, 1, 65535),
    nodeEnv,
    isProduction: nodeEnv === 'production' || isVercel,
    isVercel,
    allowedHosts,
    mockMode: parseBool(env.MOCK, false),
    envFileFound: foundEnv,
    rateLimitRpm: parseIntSafe(env.RATE_LIMIT_RPM, 60, 1, 10000),
    autoDescribeImagesFallback: parseBool(env.AUTO_DESCRIBE_IMAGES_FALLBACK, false),
    titleModelId: env.TITLE_MODEL_ID?.trim() || '',
    upstreamTimeoutMs: parseIntSafe(env.UPSTREAM_TIMEOUT_MS, 120000, 1000, 600000),
    models,
    imageGenModels,
    agentDefaults: {
      keyPoolEnabled: parseBool(env.KEY_POOL_ENABLED, false),
      maxConcurrency: parseIntSafe(env.AGENT_MAX_CONCURRENCY, 4, 1, 8),
      maxAgentCalls: parseIntSafe(env.AGENT_MAX_CALLS, 12, 1, 20),
      maxTotalTokens: parseIntSafe(env.AGENT_MAX_TOKENS, 120000, 1000, 1000000),
      maxWallTimeMs: parseIntSafe(env.AGENT_MAX_WALL_TIME_MS, 300000, 5000, 600000),
      maxLoopIterations: parseIntSafe(env.AGENT_MAX_LOOP_ITERATIONS, 3, 1, 5),
    },
  };
}

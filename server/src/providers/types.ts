export type ErrorCode =
  | 'AUTH'
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'CONTEXT_TOO_LONG'
  | 'CONTENT_FILTERED'
  | 'UPSTREAM_5XX'
  | 'BAD_REQUEST'
  | 'UNKNOWN';

export type ThinkingDepth = 'fast' | 'balanced' | 'deep';

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; dataBase64: string };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: ContentPart[];
}

export type StreamEvent =
  | { type: 'start'; model: string }
  | { type: 'reasoning'; text: string }
  | { type: 'delta'; text: string }
  | { type: 'usage'; inputTokens?: number; outputTokens?: number }
  | { type: 'done'; finishReason: 'stop' | 'length' | 'error' | 'aborted' }
  | { type: 'error'; code: ErrorCode; message: string; retryable: boolean; retryAfterMs?: number };

export interface ProviderStreamRequest {
  messages: ChatMessage[];
  system?: string;
  temperature?: number;
  maxTokens?: number;
  signal: AbortSignal;
  /** Optional key override selected by KeyHealthRegistry */
  apiKeyOverride?: string;
  /** Disable vendor reasoning tokens when structured JSON output is expected */
  disableThinking?: boolean;
  /** Reasoning effort depth: fast (no thinking), balanced (low effort), deep (full budget) */
  depth?: ThinkingDepth;
}

export interface ProviderAdapter {
  id: string;
  displayName: string;
  capabilities: {
    images: boolean;
    maxContextTokens: number;
  };
  /** Vendors such as Anthropic/Gemini require strictly alternating user/assistant turns. */
  requiresStrictAlternation?: boolean;
  stream(req: ProviderStreamRequest): AsyncIterable<StreamEvent>;
}

export type ProviderFormat = 'openai' | 'anthropic' | 'gemini' | 'custom';
export type AuthType = 'bearer' | 'x-api-key' | 'header';
export type StreamingMode = 'sse' | 'none';

export interface ModelConfig {
  slot: 'A' | 'B' | 'C' | 'D';
  id: string;
  displayName: string;
  roleTag?: string;
  format: ProviderFormat;
  baseUrl: string;
  apiKey: string;
  /** Optional comma-separated key pool for same-provider round-robin/failover */
  apiKeys?: string[];
  authType: AuthType;
  authHeaderName?: string;
  streaming: StreamingMode;
  modelId: string;
  contextWindow: number;
  supportsImages: boolean;
  extraBody?: Record<string, unknown>;
}

export interface ImageGenConfig {
  id: string;
  displayName: string;
  baseUrl: string;
  apiKey: string;
  apiKeys?: string[];
  modelId: string;
}

export interface PublicModelInfo {
  id: string;
  displayName: string;
  roleTag?: string;
  capabilities: {
    images: boolean;
    maxContextTokens: number;
  };
  enabled: boolean;
  disabledReason?: string;
  format: ProviderFormat | 'mock';
  streaming: StreamingMode;
}

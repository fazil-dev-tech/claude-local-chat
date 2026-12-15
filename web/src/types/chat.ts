export type ThemeMode = 'system' | 'light' | 'dark';

export type OrchestrationMode =
  | 'single'
  | 'auto'
  | 'pipeline'
  | 'parallel'
  | 'debate'
  | 'writer-critic';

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
  format: 'openai' | 'anthropic' | 'gemini' | 'custom' | 'mock';
  streaming: 'sse' | 'none';
}

export interface KeyHealthSnapshot {
  keyId: string;
  modelId: string;
  displayName: string;
  kind: 'llm' | 'image';
  enabled: boolean;
  state: 'healthy' | 'cooling-down' | 'dead';
  totalRequests: number;
  totalErrors: number;
  rollingErrorRate: number;
  cooldownRemainingMs: number;
  lastErrorCode?: string;
  lastUsedAt?: number;
}

export interface PublicAgentInfo {
  id: string;
  role: string;
  description: string;
  preferredModels: string[];
  allowedTools: string[];
  temperature: number;
  maxTokens: number;
  maxRetries: number;
  timeoutMs: number;
  critical: boolean;
}

export interface KillSwitchStatus {
  active: boolean;
  reason: string;
  activeRunCount: number;
}

export interface BudgetSnapshot {
  callsUsed: number;
  maxAgentCalls: number;
  tokensUsed: number;
  inputTokensUsed?: number;
  outputTokensUsed?: number;
  maxTotalTokens: number;
  elapsedMs: number;
  maxWallTimeMs: number;
  loopIterations: number;
  maxLoopIterations: number;
}

export interface AgentStepUiState {
  nodeId: string;
  agentId: string;
  role: string;
  modelId: string;
  keyId: string;
  status: 'running' | 'done' | 'repaired' | 'fallback' | 'error';
  inputHash?: string;
  tokens?: number;
  latencyMs?: number;
  repaired?: boolean;
  outputSummary?: string;
  structuredOutput?: unknown;
  partialText?: string;
  error?: string;
}

export interface AgentRunTrace {
  runId: string;
  mode: OrchestrationMode;
  planNodes: Array<{ id: string; title: string; agentId: string; dependsOn: string[] }>;
  steps: AgentStepUiState[];
  budget?: BudgetSnapshot;
}

export type ImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export interface MessageAttachment {
  id: string;
  kind: 'image' | 'text';
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** For images: base64 payload without data URL prefix */
  dataBase64?: string;
  /** For images: resized preview data URL */
  previewUrl?: string;
  width?: number;
  height?: number;
  /** For text/code/pdf-as-text files: extracted UTF-8 text */
  extractedText?: string;
}

export type MessageStatus =
  | 'complete'
  | 'streaming'
  | 'stopped'
  | 'interrupted'
  | 'error'
  | 'empty';

export interface MessageErrorInfo {
  code: string;
  message: string;
  retryable: boolean;
}

export interface StoredMessage {
  id: string;
  parentId: string | null;
  role: 'user' | 'assistant';
  text: string;
  reasoningText?: string;
  agentTrace?: AgentRunTrace;
  attachments?: MessageAttachment[];
  modelId?: string;
  modelDisplayName?: string;
  status: MessageStatus;
  finishReason?: 'stop' | 'length' | 'error' | 'aborted';
  error?: MessageErrorInfo;
  notices?: string[];
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
  feedback?: 'up' | 'down' | null;
  compareGroupId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  pinned: boolean;
  selectedModelId: string;
  orchestrationMode?: OrchestrationMode;
  compareMode: boolean;
  draft: string;
  /** Map from parent message id (or '__root__') to selected child message id */
  selectedChildByParent: Record<string, string>;
  messages: Record<string, StoredMessage>;
  createdAt: number;
  updatedAt: number;
}

export interface AppSettings {
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  theme: ThemeMode;
}

export interface ToastMessage {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  title?: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  persistent?: boolean;
}

export interface ArtifactPreview {
  id: string;
  language: 'html' | 'svg' | 'markdown';
  title: string;
  code: string;
}

export interface ActiveBranchNode {
  message: StoredMessage;
  siblings: StoredMessage[];
  siblingIndex: number;
  compareSiblings?: StoredMessage[];
}

import type { z } from 'zod';
import type { ErrorCode } from '../providers/types.js';

export type OrchestrationMode =
  | 'single'
  | 'auto'
  | 'pipeline'
  | 'parallel'
  | 'debate'
  | 'writer-critic'
  | 'deep-research';

export type AgentId =
  | 'router'
  | 'planner'
  | 'researcher'
  | 'coder'
  | 'critic'
  | 'synthesizer';

export type AgentToolName =
  | 'calculator'
  | 'json_validate'
  | 'generate_image'
  | 'web_search'
  | 'fetch_url';

export type KeyHealthState = 'healthy' | 'cooling-down' | 'dead';

export interface KeyHealthSnapshot {
  keyId: string;
  modelId: string;
  displayName: string;
  kind: 'llm' | 'image';
  enabled: boolean;
  state: KeyHealthState;
  totalRequests: number;
  totalErrors: number;
  rollingErrorRate: number;
  cooldownRemainingMs: number;
  lastErrorCode?: ErrorCode;
  lastUsedAt?: number;
}

export interface AgentDefinition<TSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  id: AgentId;
  role: string;
  description: string;
  systemPrompt: string;
  preferredModels: string[];
  temperature: number;
  maxTokens: number;
  allowedTools: AgentToolName[];
  outputSchema: TSchema;
  outputSchemaDescription: string;
  maxRetries: number;
  timeoutMs: number;
  critical: boolean;
}

export interface PublicAgentInfo {
  id: AgentId;
  role: string;
  description: string;
  preferredModels: string[];
  allowedTools: AgentToolName[];
  temperature: number;
  maxTokens: number;
  maxRetries: number;
  timeoutMs: number;
  critical: boolean;
}

export interface DagNodeSpec {
  id: string;
  title: string;
  agentId: AgentId;
  instructions: string;
  dependsOn: string[];
  preferredModelOverride?: string;
}

export interface RunBudgetConfig {
  maxAgentCalls: number;
  maxTotalTokens: number;
  maxWallTimeMs: number;
  maxLoopIterations: number;
  maxConcurrency: number;
}

export interface BudgetSnapshot {
  callsUsed: number;
  maxAgentCalls: number;
  tokensUsed: number;
  inputTokensUsed: number;
  outputTokensUsed: number;
  maxTotalTokens: number;
  elapsedMs: number;
  maxWallTimeMs: number;
  loopIterations: number;
  maxLoopIterations: number;
}

export interface AgentStepRecord {
  runId: string;
  nodeId: string;
  agentId: AgentId;
  role: string;
  modelId: string;
  keyId: string;
  inputHash: string;
  status: 'running' | 'done' | 'repaired' | 'fallback' | 'error' | 'skipped';
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  repaired: boolean;
  outputSummary?: string;
  structuredOutput?: unknown;
  error?: string;
}

export interface RunScratchpad {
  runId: string;
  mode: OrchestrationMode;
  userGoal: string;
  conversationSummary: string;
  stepOutputs: Record<string, { agentId: AgentId; title: string; summary: string; data?: unknown }>;
  warnings: string[];
  generatedArtifacts: string[];
}

export type AgentSseEvent =
  | {
      type: 'plan';
      runId: string;
      mode: OrchestrationMode;
      nodes: Array<{ id: string; title: string; agentId: AgentId; dependsOn: string[] }>;
    }
  | {
      type: 'agent_start';
      runId: string;
      nodeId: string;
      agentId: AgentId;
      role: string;
      modelId: string;
      keyId: string;
    }
  | {
      type: 'agent_delta';
      runId: string;
      nodeId: string;
      agentId: AgentId;
      text: string;
    }
  | {
      type: 'agent_done';
      runId: string;
      nodeId: string;
      agentId: AgentId;
      modelId: string;
      keyId: string;
      inputHash: string;
      tokens: number;
      latencyMs: number;
      repaired: boolean;
      outcome: 'done' | 'repaired' | 'fallback';
      outputSummary: string;
      structuredOutput?: unknown;
    }
  | {
      type: 'agent_error';
      runId: string;
      nodeId: string;
      agentId: AgentId;
      modelId: string;
      code: ErrorCode | 'SCHEMA_ERROR' | 'BUDGET_EXCEEDED' | 'TOOL_DENIED' | 'KILL_SWITCH';
      message: string;
      critical: boolean;
      latencyMs: number;
    }
  | {
      type: 'budget_update';
      runId: string;
      budget: BudgetSnapshot;
    };

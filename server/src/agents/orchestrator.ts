import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config.js';
import type { ValidatedChatRequest } from '../core/validation.js';
import { fitMessagesToContextBudget, executeChatPipeline, type PipelineSseEvent } from '../core/pipeline.js';
import { cleanText, normalizeMessages } from '../core/normalize.js';
import { log, redactSecrets } from '../logger.js';
import type { RegisteredModel, ProviderRegistry } from '../providers/index.js';
import type { ChatMessage, ErrorCode, ThinkingDepth } from '../providers/types.js';
import { KillSwitchManager, RunBudgetTracker } from './budget.js';
import {
  buildCompactConversationSummary,
  computeInputHash,
  formatScratchpadForAgent,
  summarizeAgentStructuredOutput,
  wrapUntrustedAgentOutput,
} from './context.js';
import { executeDag, validateAndSortDag } from './dag.js';
import { loadAgentDefinitions } from './definitions.js';
import type { KeyHealthRegistry } from './keyRegistry.js';
import { validateAgainstSchema, validateWithSingleRepair } from './schemaRepair.js';
import { executeAllowlistedTool } from './tools.js';
import type {
  AgentDefinition,
  AgentId,
  AgentSseEvent,
  AgentToolName,
  DagNodeSpec,
  OrchestrationMode,
  RunBudgetConfig,
  RunScratchpad,
} from './types.js';

export type OrchestratorStreamEvent = PipelineSseEvent | AgentSseEvent;

class AsyncEventChannel<T> {
  private readonly queue: T[] = [];
  private readonly waiters: Array<(item: IteratorResult<T>) => void> = [];
  private closed = false;

  push(item: T): void {
    if (this.closed) return;
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter({ value: item, done: false });
    } else {
      this.queue.push(item);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter({ value: undefined as unknown as T, done: true });
    }
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T, void, undefined> {
    while (true) {
      if (this.queue.length > 0) {
        yield this.queue.shift()!;
        continue;
      }
      if (this.closed) return;
      const next = await new Promise<IteratorResult<T>>((resolve) => {
        this.waiters.push(resolve);
      });
      if (next.done) return;
      yield next.value;
    }
  }
}

export interface OrchestratorDependencies {
  config: AppConfig;
  registry: ProviderRegistry;
  keyRegistry: KeyHealthRegistry;
  killSwitch: KillSwitchManager;
  agentDefinitions?: Record<AgentId, AgentDefinition>;
}

export interface OrchestrateRequest {
  mode: OrchestrationMode;
  depth?: ThinkingDepth;
  modelId: string;
  messages: ValidatedChatRequest['messages'];
  system?: string;
  temperature?: number;
  maxTokens?: number;
  budgetOverride?: Partial<RunBudgetConfig>;
  requestId: string;
  signal: AbortSignal;
}

interface ModelCallOutcome {
  ok: boolean;
  text: string;
  reasoningText: string;
  modelId: string;
  keyId: string;
  inputTokens: number;
  outputTokens: number;
  errorCode?: ErrorCode;
  errorMessage?: string;
  retryAfterMs?: number;
}

function buildOrderedCandidateModels(
  agent: AgentDefinition,
  registry: ProviderRegistry,
  keyRegistry: KeyHealthRegistry,
  preferredOverride?: string,
  excludeModels: string[] = [],
  requiresImages = false,
): RegisteredModel[] {
  const seen = new Set<string>();
  const out: RegisteredModel[] = [];

  const pushIfEligible = (id: string) => {
    if (!id || seen.has(id) || excludeModels.includes(id)) return;
    seen.add(id);
    const reg = registry.get(id);
    if (!reg || !reg.enabled) return;
    if (requiresImages && !reg.adapter.capabilities.images) return;
    if (!keyRegistry.hasAvailableKey(id)) return;
    out.push(reg);
  };

  if (preferredOverride) pushIfEligible(preferredOverride);
  for (const id of agent.preferredModels) pushIfEligible(id);
  for (const reg of registry.listAll()) pushIfEligible(reg.config.id);

  // If all preferred healthy models were excluded (e.g. only 1 model enabled), relax exclusion
  if (out.length === 0 && excludeModels.length > 0) {
    return buildOrderedCandidateModels(agent, registry, keyRegistry, preferredOverride, [], requiresImages);
  }
  return out;
}

async function runSingleAgentCall(options: {
  agent: AgentDefinition;
  nodeId: string;
  model: RegisteredModel;
  keyId: string;
  apiKeySecret: string;
  systemPrompt: string;
  messages: ChatMessage[];
  temperature: number;
  maxTokens: number;
  signal: AbortSignal;
  timeoutMs: number;
  keyRegistry: KeyHealthRegistry;
  disableThinking?: boolean;
  depth?: ThinkingDepth;
  onDelta?: (chunk: string) => void;
  onReasoning?: (chunk: string) => void;
}): Promise<ModelCallOutcome> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(options.signal.reason);
  if (options.signal.aborted) {
    controller.abort(options.signal.reason);
  } else {
    options.signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(new Error('Agent step timed out')), options.timeoutMs);

  let text = '';
  let reasoningText = '';
  let inputTokens = 0;
  let outputTokens = 0;
  let errCode: ErrorCode | undefined;
  let errMsg: string | undefined;
  let errRetryAfterMs: number | undefined;

  try {
    const normalized = normalizeMessages(options.messages, {
      requiresStrictAlternation: options.model.adapter.requiresStrictAlternation,
    });

    const budget = fitMessagesToContextBudget(
      normalized.messages,
      options.systemPrompt,
      options.model.adapter.capabilities.maxContextTokens,
      options.maxTokens,
      undefined,
      options.model.adapter.requiresStrictAlternation,
    );

    if (!budget.ok) {
      return {
        ok: false,
        text: '',
        reasoningText: '',
        modelId: options.model.config.id,
        keyId: options.keyId,
        inputTokens: 0,
        outputTokens: 0,
        errorCode: 'CONTEXT_TOO_LONG',
        errorMessage: `Agent input exceeds context budget for ${options.model.adapter.displayName}.`,
      };
    }

    for await (const ev of options.model.adapter.stream({
      messages: budget.messages,
      system: options.systemPrompt,
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      signal: controller.signal,
      apiKeyOverride: options.apiKeySecret || undefined,
      disableThinking: options.disableThinking,
      depth: options.depth,
    })) {
      if (options.signal.aborted) {
        return {
          ok: false,
          text,
          reasoningText,
          modelId: options.model.config.id,
          keyId: options.keyId,
          inputTokens,
          outputTokens,
          errorCode: 'UNKNOWN',
          errorMessage: 'Aborted by user or kill switch.',
        };
      }

      if (ev.type === 'reasoning') {
        reasoningText += ev.text;
        options.onReasoning?.(ev.text);
      } else if (ev.type === 'delta') {
        text += ev.text;
        options.onDelta?.(ev.text);
      } else if (ev.type === 'usage') {
        inputTokens = ev.inputTokens ?? inputTokens;
        outputTokens = ev.outputTokens ?? outputTokens;
      } else if (ev.type === 'error') {
        errCode = ev.code;
        errMsg = redactSecrets(ev.message);
        errRetryAfterMs = ev.retryAfterMs;
      }
    }

    if (errCode) {
      options.keyRegistry.recordFailure(options.keyId, errCode, errRetryAfterMs);
      return {
        ok: false,
        text,
        reasoningText,
        modelId: options.model.config.id,
        keyId: options.keyId,
        inputTokens,
        outputTokens,
        errorCode: errCode,
        errorMessage: errMsg ?? 'Upstream provider error.',
        retryAfterMs: errRetryAfterMs,
      };
    }

    options.keyRegistry.recordSuccess(options.keyId);
    if (outputTokens === 0 && text.length > 0) {
      outputTokens = Math.ceil(text.length / 4);
    }

    return {
      ok: true,
      text,
      reasoningText,
      modelId: options.model.config.id,
      keyId: options.keyId,
      inputTokens,
      outputTokens,
    };
  } catch (err) {
    const isAborted = options.signal.aborted;
    const mappedCode: ErrorCode = isAborted ? 'UNKNOWN' : 'NETWORK';
    if (!isAborted) {
      options.keyRegistry.recordFailure(options.keyId, mappedCode);
    }
    return {
      ok: false,
      text,
      reasoningText,
      modelId: options.model.config.id,
      keyId: options.keyId,
      inputTokens,
      outputTokens,
      errorCode: mappedCode,
      errorMessage: redactSecrets(err instanceof Error ? err.message : 'Agent execution error'),
    };
  } finally {
    clearTimeout(timer);
    options.signal.removeEventListener('abort', onParentAbort);
  }
}

const TOOL_TAG_RE = /\[TOOL:([a-z0-9_]+)\s+(\{[\s\S]*?\})\]/gi;
const KNOWN_TOOLS = new Set<AgentToolName>([
  'calculator',
  'json_validate',
  'generate_image',
  'web_search',
  'fetch_url',
]);

async function processToolDirectives(
  rawText: string,
  agent: AgentDefinition,
  scratchpad: RunScratchpad,
  deps: OrchestratorDependencies,
  signal: AbortSignal,
): Promise<{ count: number; feedbackParts: string[] }> {
  const matches = [...rawText.matchAll(TOOL_TAG_RE)];
  const feedbackParts: string[] = [];
  let count = 0;

  for (const m of matches.slice(0, 3)) {
    const toolName = (m[1] ?? '').toLowerCase() as AgentToolName;
    if (!KNOWN_TOOLS.has(toolName)) {
      continue;
    }
    let args: Record<string, unknown>;
    try {
      args = JSON.parse(m[2] ?? '{}') as Record<string, unknown>;
    } catch {
      continue;
    }
    count += 1;
    const res = await executeAllowlistedTool(
      agent,
      { name: toolName, args },
      { mockMode: deps.config.mockMode, keyRegistry: deps.keyRegistry, signal },
    );
    if (!res.ok) {
      const msg = res.error || `Tool ${toolName} failed.`;
      scratchpad.warnings.push(msg);
      feedbackParts.push(`[TOOL_RESULT:${toolName} ERROR]\n${msg}`);
    } else {
      if (res.artifactMarkdown) {
        scratchpad.generatedArtifacts.push(res.artifactMarkdown);
      }
      if (res.output) {
        feedbackParts.push(`[TOOL_RESULT:${toolName} OK]\n${res.output.slice(0, 6000)}`);
      }
    }
  }

  return { count, feedbackParts };
}

export async function* orchestrateChatRun(
  req: OrchestrateRequest,
  deps: OrchestratorDependencies,
): AsyncGenerator<OrchestratorStreamEvent, void, undefined> {
  const runId = randomUUID();
  const defs = deps.agentDefinitions ?? loadAgentDefinitions(process.env.AGENT_DEFINITIONS_JSON);

  if (deps.killSwitch.isActive()) {
    yield {
      type: 'error',
      code: 'BAD_REQUEST',
      message: 'Global Kill Switch is currently active. Disable the kill switch in Agent Inspector to run orchestration.',
      retryable: false,
    };
    yield { type: 'done', finishReason: 'error' };
    return;
  }

  const reqDepth: ThinkingDepth = req.depth ?? 'balanced';

  // Single mode bypasses orchestration completely
  if (req.mode === 'single') {
    yield* executeChatPipeline(
      {
        modelId: req.modelId,
        depth: reqDepth,
        messages: req.messages,
        system: req.system,
        temperature: req.temperature,
        maxTokens: req.maxTokens,
      },
      {
        getModel: (id) => deps.registry.get(id),
        findVisionFallback: (id) => deps.registry.findVisionCapableAlternative(id),
        autoDescribeImagesFallback: deps.config.autoDescribeImagesFallback,
      },
      req.signal,
      req.requestId,
    );
    return;
  }

  const runController = new AbortController();
  const onClientAbort = () => runController.abort(req.signal.reason);
  if (req.signal.aborted) {
    runController.abort(req.signal.reason);
  } else {
    req.signal.addEventListener('abort', onClientAbort, { once: true });
  }
  deps.killSwitch.registerRun(runId, runController);

  const requestedWallMs = Math.min(
    600_000,
    Math.max(2000, req.budgetOverride?.maxWallTimeMs ?? deps.config.agentDefaults.maxWallTimeMs),
  );
  // Keep Vercel serverless execution well under its 60s hard socket limit
  const effectiveWallMs = deps.config.isVercel ? Math.min(requestedWallMs, 42_000) : requestedWallMs;

  const budgetCfg: RunBudgetConfig = {
    maxAgentCalls: Math.min(
      20,
      Math.max(1, req.budgetOverride?.maxAgentCalls ?? deps.config.agentDefaults.maxAgentCalls),
    ),
    maxTotalTokens: Math.min(
      1_000_000,
      Math.max(500, req.budgetOverride?.maxTotalTokens ?? deps.config.agentDefaults.maxTotalTokens),
    ),
    maxWallTimeMs: effectiveWallMs,
    maxLoopIterations: Math.min(
      5,
      Math.max(
        1,
        reqDepth === 'fast'
          ? 1
          : reqDepth === 'balanced'
            ? Math.min(2, req.budgetOverride?.maxLoopIterations ?? deps.config.agentDefaults.maxLoopIterations)
            : (req.budgetOverride?.maxLoopIterations ?? deps.config.agentDefaults.maxLoopIterations),
      ),
    ),
    maxConcurrency: Math.min(
      8,
      Math.max(1, req.budgetOverride?.maxConcurrency ?? deps.config.agentDefaults.maxConcurrency),
    ),
  };

  const budget = new RunBudgetTracker(budgetCfg);
  const { userGoal, summary } = buildCompactConversationSummary(req.messages);
  const containsImages = req.messages.some((m) => m.content.some((p) => p.type === 'image'));

  const scratchpad: RunScratchpad = {
    runId,
    mode: req.mode,
    userGoal,
    conversationSummary: summary,
    stepOutputs: {},
    warnings: [],
    generatedArtifacts: [],
  };

  const channel = new AsyncEventChannel<OrchestratorStreamEvent>();

  const emitBudget = () => {
    channel.push({
      type: 'budget_update',
      runId,
      budget: budget.getSnapshot(),
    });
  };

  const executeSpecialistNode = async (options: {
    nodeId: string;
    agentId: AgentId;
    instructions: string;
    preferredModelOverride?: string;
    excludeModelIds?: string[];
    includeUserImages?: boolean;
    streamToFinal?: boolean;
  }): Promise<{
    ok: boolean;
    modelUsed?: string;
    structured?: unknown;
    rawText: string;
    errorCode?: ErrorCode;
    errorMessage?: string;
  }> => {
    const agent = defs[options.agentId];
    const startedAt = Date.now();
    let lastErrCode: ErrorCode | undefined;
    let lastErrMessage: string | undefined;

    if (runController.signal.aborted) {
      return { ok: false, rawText: '' };
    }

    const budgetCheck = budget.checkBeforeCall();
    if (!budgetCheck.ok) {
      scratchpad.warnings.push(budgetCheck.reason);
      channel.push({
        type: 'agent_error',
        runId,
        nodeId: options.nodeId,
        agentId: agent.id,
        modelId: options.preferredModelOverride || agent.preferredModels[0] || req.modelId,
        code: 'BUDGET_EXCEEDED',
        message: budgetCheck.reason,
        critical: agent.critical,
        latencyMs: 0,
      });
      return { ok: false, rawText: '' };
    }

    const candidates = buildOrderedCandidateModels(
      agent,
      deps.registry,
      deps.keyRegistry,
      options.preferredModelOverride,
      options.excludeModelIds ?? [],
      Boolean(options.includeUserImages && containsImages),
    );

    if (candidates.length === 0) {
      const msg = `No enabled healthy model available for agent "${agent.role}".`;
      scratchpad.warnings.push(msg);
      channel.push({
        type: 'agent_error',
        runId,
        nodeId: options.nodeId,
        agentId: agent.id,
        modelId: req.modelId,
        code: 'AUTH',
        message: msg,
        critical: agent.critical,
        latencyMs: 0,
      });
      return { ok: false, rawText: '' };
    }

    const scratchpadText = formatScratchpadForAgent(scratchpad);
    const userPrompt = `${options.instructions}\n\n---\n${scratchpadText}`;
    const inputHash = computeInputHash(`${agent.id}:${userPrompt}`);

    const userContent: ChatMessage['content'] = [{ type: 'text', text: userPrompt }];
    if (options.includeUserImages && containsImages) {
      for (const m of req.messages) {
        for (const p of m.content) {
          if (p.type === 'image') {
            userContent.push(p);
          }
        }
      }
    }

    for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
      if (runController.signal.aborted) return { ok: false, rawText: '' };

      const candidate = candidates[cIdx]!;
      const acquired = deps.keyRegistry.acquireKey(candidate.config.id);
      if (!acquired) continue;

      const checkAgain = budget.checkBeforeCall();
      if (!checkAgain.ok) {
        scratchpad.warnings.push(checkAgain.reason);
        return { ok: false, rawText: '' };
      }

      budget.consumeCall();
      emitBudget();

      channel.push({
        type: 'agent_start',
        runId,
        nodeId: options.nodeId,
        agentId: agent.id,
        role: agent.role,
        modelId: candidate.config.id,
        keyId: acquired.keyId,
      });

      const baseSysPrompt =
        options.streamToFinal && req.system?.trim()
          ? `${cleanText(req.system)}\n\n${agent.systemPrompt}`
          : agent.systemPrompt;
      const toolGuide =
        !options.streamToFinal && agent.id !== 'synthesizer' && agent.allowedTools.length > 0
          ? `\n\nAllowed tools (use ONLY if helpful before returning your final JSON): ${agent.allowedTools.join(', ')}.\n` +
            `To call a tool, output [TOOL:tool_name {"query":"..." | "url":"..." | "expression":"..." | "json":"..." | "prompt":"..."}] and wait for the tool result turn before emitting final JSON.`
          : '';
      const sysPrompt = `${baseSysPrompt}${toolGuide}`;

      const turnMessages: ChatMessage[] = [{ role: 'user', content: userContent }];
      const baseAgentMax =
        options.streamToFinal && req.maxTokens !== undefined
          ? Math.min(req.maxTokens, agent.maxTokens)
          : agent.id === 'router'
            ? 256
            : options.agentId === 'planner'
              ? reqDepth === 'deep'
                ? 1400
                : 512
              : reqDepth === 'fast'
                ? Math.min(agent.maxTokens, 900)
                : reqDepth === 'balanced'
                  ? Math.min(agent.maxTokens, 1600)
                  : agent.maxTokens;

      const callTimeout = Math.min(agent.timeoutMs, Math.max(2000, budget.getRemainingWallTimeMs()));
      let callOutcome = await runSingleAgentCall({
        agent,
        nodeId: options.nodeId,
        model: candidate,
        keyId: acquired.keyId,
        apiKeySecret: acquired.secret,
        systemPrompt: sysPrompt,
        messages: turnMessages,
        temperature: options.streamToFinal && req.temperature !== undefined ? req.temperature : agent.temperature,
        maxTokens: baseAgentMax,
        signal: runController.signal,
        timeoutMs: callTimeout,
        keyRegistry: deps.keyRegistry,
        disableThinking: !options.streamToFinal && agent.id !== 'synthesizer',
        depth: options.streamToFinal ? reqDepth : 'fast',
        onDelta: (chunk) => {
          if (options.streamToFinal) {
            channel.push({ type: 'delta', text: chunk });
          } else {
            channel.push({
              type: 'agent_delta',
              runId,
              nodeId: options.nodeId,
              agentId: agent.id,
              text: chunk,
            });
          }
        },
        onReasoning: (rChunk) => {
          if (options.streamToFinal) {
            channel.push({ type: 'reasoning', text: rChunk });
          }
        },
      });

      budget.addTokens(callOutcome.inputTokens, callOutcome.outputTokens);
      emitBudget();

      // ReAct tool-use loop (up to 2 rounds) when a structured specialist invokes tools before returning valid JSON
      if (
        callOutcome.ok &&
        !options.streamToFinal &&
        agent.id !== 'synthesizer' &&
        agent.allowedTools.length > 0
      ) {
        let totalToolInput = callOutcome.inputTokens;
        let totalToolOutput = callOutcome.outputTokens;
        for (let round = 0; round < 2; round++) {
          if (runController.signal.aborted) break;
          const alreadyValidJson = validateAgainstSchema(callOutcome.text, agent.outputSchema).ok;
          if (alreadyValidJson) break;

          const toolRes = await processToolDirectives(
            callOutcome.text,
            agent,
            scratchpad,
            deps,
            runController.signal,
          );
          if (toolRes.count === 0 || toolRes.feedbackParts.length === 0) break;

          const canContinue = budget.checkBeforeCall();
          if (!canContinue.ok) {
            scratchpad.warnings.push(canContinue.reason);
            break;
          }
          budget.consumeCall();
          emitBudget();
          channel.push({
            type: 'agent_delta',
            runId,
            nodeId: options.nodeId,
            agentId: agent.id,
            text: `\n[Ran ${toolRes.count} tool call(s)]\n`,
          });

          turnMessages.push(
            { role: 'assistant', content: [{ type: 'text', text: callOutcome.text }] },
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text:
                    `${wrapUntrustedAgentOutput('tool_results', toolRes.feedbackParts.join('\n\n'))}\n\n` +
                    'Using those tool results, now return ONLY valid JSON matching your required schema.',
                },
              ],
            },
          );

          const nextOutcome = await runSingleAgentCall({
            agent,
            nodeId: `${options.nodeId}:tool${round + 1}`,
            model: candidate,
            keyId: acquired.keyId,
            apiKeySecret: acquired.secret,
            systemPrompt: sysPrompt,
            messages: turnMessages,
            temperature: agent.temperature,
            maxTokens: agent.maxTokens,
            signal: runController.signal,
            timeoutMs: Math.min(agent.timeoutMs, Math.max(2000, budget.getRemainingWallTimeMs())),
            keyRegistry: deps.keyRegistry,
            disableThinking: true,
            onDelta: (chunk) => {
              channel.push({
                type: 'agent_delta',
                runId,
                nodeId: options.nodeId,
                agentId: agent.id,
                text: chunk,
              });
            },
          });
          totalToolInput += nextOutcome.inputTokens;
          totalToolOutput += nextOutcome.outputTokens;
          budget.addTokens(nextOutcome.inputTokens, nextOutcome.outputTokens);
          emitBudget();
          callOutcome = {
            ...nextOutcome,
            inputTokens: totalToolInput,
            outputTokens: totalToolOutput,
          };
          if (!callOutcome.ok) break;
        }
      }

      if (!callOutcome.ok) {
        const latencyMs = Date.now() - startedAt;
        log('warn', 'Agent model attempt failed', {
          requestId: req.requestId,
          runId,
          nodeId: options.nodeId,
          agentId: agent.id,
          modelId: candidate.config.id,
          keyId: acquired.keyId,
          inputHash,
          latencyMs,
          outcome: callOutcome.errorCode,
        });
        lastErrCode = callOutcome.errorCode;
        lastErrMessage = callOutcome.errorMessage;
        channel.push({
          type: 'agent_error',
          runId,
          nodeId: options.nodeId,
          agentId: agent.id,
          modelId: candidate.config.id,
          code: callOutcome.errorCode ?? 'UNKNOWN',
          message: callOutcome.errorMessage ?? 'Model call failed',
          critical: agent.critical && cIdx === candidates.length - 1,
          latencyMs,
        });
        if (options.streamToFinal && callOutcome.text.trim().length > 0) {
          // Do not switch models after streaming partial final answer to user
          return {
            ok: false,
            modelUsed: candidate.config.id,
            rawText: callOutcome.text,
            errorCode: callOutcome.errorCode,
            errorMessage: callOutcome.errorMessage,
          };
        }
        continue; // Fallback to next preferred model
      }

      // Final synthesizer does not need JSON parsing
      if (options.streamToFinal || agent.id === 'synthesizer') {
        await processToolDirectives(callOutcome.text, agent, scratchpad, deps, runController.signal);
        const latencyMs = Date.now() - startedAt;
        const totalTokens = callOutcome.inputTokens + callOutcome.outputTokens;

        log('info', 'Agent step completed', {
          requestId: req.requestId,
          runId,
          nodeId: options.nodeId,
          agentId: agent.id,
          modelId: candidate.config.id,
          keyId: acquired.keyId,
          inputHash,
          tokens: totalTokens,
          latencyMs,
          outcome: 'done',
        });

        channel.push({
          type: 'agent_done',
          runId,
          nodeId: options.nodeId,
          agentId: agent.id,
          modelId: candidate.config.id,
          keyId: acquired.keyId,
          inputHash,
          tokens: totalTokens,
          latencyMs,
          repaired: false,
          outcome: cIdx > 0 ? 'fallback' : 'done',
          outputSummary: callOutcome.text.slice(0, 180),
        });
        return { ok: true, modelUsed: candidate.config.id, rawText: callOutcome.text };
      }

      // Validate structured output against Zod schema with at most 1 repair retry
      let repairTokens = 0;
      const validated = await validateWithSingleRepair({
        initialText: callOutcome.text,
        schema: agent.outputSchema,
        schemaDescription: agent.outputSchemaDescription,
        attemptRepair: async (repairPrompt) => {
          const canRepair = budget.checkBeforeCall();
          if (!canRepair.ok || runController.signal.aborted) return null;
          budget.consumeCall();
          emitBudget();
          const repairOutcome = await runSingleAgentCall({
            agent,
            nodeId: `${options.nodeId}:repair`,
            model: candidate,
            keyId: acquired.keyId,
            apiKeySecret: acquired.secret,
            systemPrompt: agent.systemPrompt,
            messages: [{ role: 'user', content: [{ type: 'text', text: repairPrompt }] }],
            temperature: 0,
            maxTokens: agent.maxTokens,
            signal: runController.signal,
            timeoutMs: Math.min(25_000, Math.max(2000, budget.getRemainingWallTimeMs())),
            keyRegistry: deps.keyRegistry,
            disableThinking: true,
          });
          repairTokens += repairOutcome.inputTokens + repairOutcome.outputTokens;
          budget.addTokens(repairOutcome.inputTokens, repairOutcome.outputTokens);
          emitBudget();
          return repairOutcome.ok ? repairOutcome.text : null;
        },
      });

      const latencyMs = Date.now() - startedAt;
      const totalTokens = callOutcome.inputTokens + callOutcome.outputTokens + repairTokens;

      if (!validated.ok) {
        log('warn', 'Agent schema validation failed after repair retry', {
          requestId: req.requestId,
          runId,
          nodeId: options.nodeId,
          agentId: agent.id,
          modelId: candidate.config.id,
          keyId: acquired.keyId,
          inputHash,
          latencyMs,
          outcome: 'SCHEMA_ERROR',
        });
        channel.push({
          type: 'agent_error',
          runId,
          nodeId: options.nodeId,
          agentId: agent.id,
          modelId: candidate.config.id,
          code: 'SCHEMA_ERROR',
          message: validated.errorSummary,
          critical: agent.critical && cIdx === candidates.length - 1,
          latencyMs,
        });
        continue; // Try next fallback model if available
      }

      await processToolDirectives(validated.finalRawText, agent, scratchpad, deps, runController.signal);
      const outputSummary = summarizeAgentStructuredOutput(agent.id, validated.data);

      scratchpad.stepOutputs[options.nodeId] = {
        agentId: agent.id,
        title: options.nodeId,
        summary: outputSummary,
        data: validated.data,
      };

      const outcomeLabel = validated.repaired ? 'repaired' : cIdx > 0 ? 'fallback' : 'done';
      log('info', 'Agent step completed', {
        requestId: req.requestId,
        runId,
        nodeId: options.nodeId,
        agentId: agent.id,
        modelId: candidate.config.id,
        keyId: acquired.keyId,
        inputHash,
        tokens: totalTokens,
        latencyMs,
        repaired: validated.repaired,
        outcome: outcomeLabel,
      });

      channel.push({
        type: 'agent_done',
        runId,
        nodeId: options.nodeId,
        agentId: agent.id,
        modelId: candidate.config.id,
        keyId: acquired.keyId,
        inputHash,
        tokens: totalTokens,
        latencyMs,
        repaired: validated.repaired,
        outcome: outcomeLabel,
        outputSummary,
        structuredOutput: validated.data,
      });

      return {
        ok: true,
        modelUsed: candidate.config.id,
        structured: validated.data,
        rawText: validated.finalRawText,
      };
    }

    if (!agent.critical) {
      scratchpad.warnings.push(`Non-critical agent "${agent.role}" did not complete.`);
    }
    return {
      ok: false,
      rawText: '',
      errorCode: lastErrCode,
      errorMessage: lastErrMessage,
    };
  };

  const runWorkerOrchestration = async () => {
    try {
      let effectiveMode: Exclude<OrchestrationMode, 'auto'> =
        req.mode === 'auto' ? 'parallel' : req.mode;

      let routerNeedsImageGen = false;

      if (req.mode === 'auto') {
        const trimmedGoal = userGoal.trim();
        const isTrivialDirectPrompt =
          !deps.config.mockMode &&
          !trimmedGoal.includes('[mock:') &&
          !containsImages &&
          reqDepth !== 'deep' &&
          trimmedGoal.length <= 140 &&
          !/\b(architect|build|create app|full[- ]?stack|deep research|investigate|compare|debate|review|audit|plan|design|diagram|step-by-step|refactor|benchmark|optimize|multi-file|implement)\b/i.test(
            trimmedGoal,
          );

        if (isTrivialDirectPrompt) {
          for await (const ev of executeChatPipeline(
            {
              modelId: req.modelId,
              depth: reqDepth,
              messages: req.messages,
              system: req.system,
              temperature: req.temperature,
              maxTokens: req.maxTokens,
            },
            {
              getModel: (id) => deps.registry.get(id),
              findVisionFallback: (id) => deps.registry.findVisionCapableAlternative(id),
              autoDescribeImagesFallback: deps.config.autoDescribeImagesFallback,
            },
            runController.signal,
            req.requestId,
          )) {
            channel.push(ev);
          }
          return;
        }

        channel.push({
          type: 'plan',
          runId,
          mode: 'auto',
          nodes: [{ id: 'router_1', title: 'Classify request complexity', agentId: 'router', dependsOn: [] }],
        });

        const routerRes = await executeSpecialistNode({
          nodeId: 'router_1',
          agentId: 'router',
          instructions: 'Classify this user request and recommend the best execution mode.',
          includeUserImages: containsImages,
        });

        if (runController.signal.aborted) {
          channel.push({ type: 'done', finishReason: 'aborted' });
          return;
        }

        const routed = routerRes.structured as
          | { recommendedMode?: OrchestrationMode; needsImageGen?: boolean }
          | undefined;
        routerNeedsImageGen = Boolean(routed?.needsImageGen);

        if (!routerRes.ok || routed?.recommendedMode === 'single') {
          const singleModelId =
            containsImages && !deps.registry.get(req.modelId)?.adapter.capabilities.images
              ? deps.registry.findVisionCapableAlternative(req.modelId)?.config.id ?? req.modelId
              : req.modelId;

          for await (const ev of executeChatPipeline(
            {
              modelId: singleModelId,
              depth: reqDepth,
              messages: req.messages,
              system: req.system,
              temperature: req.temperature,
              maxTokens: req.maxTokens,
            },
            {
              getModel: (id) => deps.registry.get(id),
              findVisionFallback: (id) => deps.registry.findVisionCapableAlternative(id),
              autoDescribeImagesFallback: deps.config.autoDescribeImagesFallback,
            },
            runController.signal,
            req.requestId,
          )) {
            channel.push(ev);
          }
          return;
        }

        effectiveMode =
          routed?.recommendedMode && routed.recommendedMode !== 'auto'
            ? routed.recommendedMode
            : 'parallel';
      }

      channel.push({ type: 'start', model: `orchestrator:${effectiveMode}` });

      // If user explicitly wants image generation (or Router flagged needsImageGen), track in budget & timeline
      const lowerGoal = userGoal.toLowerCase();
      if (
        routerNeedsImageGen ||
        lowerGoal.includes('generate image') ||
        lowerGoal.includes('create an image')
      ) {
        const imgBudgetCheck = budget.checkBeforeCall();
        if (!imgBudgetCheck.ok) {
          scratchpad.warnings.push(imgBudgetCheck.reason);
        } else {
          const imgStart = Date.now();
          budget.consumeCall();
          emitBudget();
          channel.push({
            type: 'agent_start',
            runId,
            nodeId: 'image_tool_1',
            agentId: 'coder',
            role: 'Image Generator Tool',
            modelId: 'flux-klein',
            keyId: 'flux-klein#1',
          });
          const imgToolRes = await executeAllowlistedTool(
            defs.coder,
            { name: 'generate_image', args: { prompt: userGoal } },
            {
              mockMode: deps.config.mockMode,
              keyRegistry: deps.keyRegistry,
              signal: runController.signal,
            },
          );
          const imgLatency = Date.now() - imgStart;
          if (imgToolRes.ok && imgToolRes.artifactMarkdown) {
            scratchpad.generatedArtifacts.push(imgToolRes.artifactMarkdown);
            channel.push({
              type: 'agent_done',
              runId,
              nodeId: 'image_tool_1',
              agentId: 'coder',
              modelId: 'flux-klein',
              keyId: 'flux-klein#1',
              inputHash: computeInputHash(`image:${userGoal}`),
              tokens: 0,
              latencyMs: imgLatency,
              repaired: false,
              outcome: 'done',
              outputSummary: imgToolRes.output,
            });
          } else if (imgToolRes.error) {
            scratchpad.warnings.push(imgToolRes.error);
            channel.push({
              type: 'agent_error',
              runId,
              nodeId: 'image_tool_1',
              agentId: 'coder',
              modelId: 'flux-klein',
              code: 'UNKNOWN',
              message: imgToolRes.error,
              critical: false,
              latencyMs: imgLatency,
            });
          }
        }
      }

      if (effectiveMode === 'pipeline') {
        const nodes: DagNodeSpec[] = [
          {
            id: 'research_1',
            title: 'Research & Requirements',
            agentId: 'researcher',
            instructions: 'Analyze requirements, facts, and edge cases for the user request.',
            dependsOn: [],
          },
          {
            id: 'code_1',
            title: 'Solution Authoring',
            agentId: 'coder',
            instructions: 'Build the complete technical or written deliverable using the research findings.',
            dependsOn: ['research_1'],
          },
          {
            id: 'critic_1',
            title: 'Independent Review',
            agentId: 'critic',
            instructions: 'Audit the proposed deliverable independently for correctness, security, and gaps.',
            dependsOn: ['code_1'],
          },
          {
            id: 'synth_1',
            title: 'Final Synthesis',
            agentId: 'synthesizer',
            instructions: 'Synthesize the final polished answer for the user.',
            dependsOn: ['critic_1'],
          },
        ];

        channel.push({ type: 'plan', runId, mode: 'pipeline', nodes });

        let coderModelUsed: string | undefined;
        await executeDag(
          nodes.slice(0, 3),
          async (node) => {
            const res = await executeSpecialistNode({
              nodeId: node.id,
              agentId: node.agentId,
              instructions: node.instructions,
              includeUserImages: node.agentId === 'researcher',
              excludeModelIds: node.agentId === 'critic' && coderModelUsed ? [coderModelUsed] : [],
            });
            if (node.agentId === 'coder') coderModelUsed = res.modelUsed;
            return res;
          },
          {
            maxConcurrency: 1,
            signal: runController.signal,
            shouldStop: () => !budget.checkBeforeCall().ok,
          },
        );
      } else if (effectiveMode === 'parallel') {
        if (reqDepth === 'fast' && !deps.config.mockMode) {
          const fastNodes: DagNodeSpec[] = [
            {
              id: 'research_1',
              title: 'Parallel Research & Edge Cases',
              agentId: 'researcher',
              instructions: 'Analyze constraints, architecture, and risks concisely.',
              dependsOn: [],
            },
            {
              id: 'code_1',
              title: 'Parallel Implementation',
              agentId: 'coder',
              instructions: 'Produce concise implementation and practical technical steps.',
              dependsOn: [],
            },
          ];
          channel.push({
            type: 'plan',
            runId,
            mode: 'parallel',
            nodes: [
              ...fastNodes,
              { id: 'synth_1', title: 'Fast Synthesis', agentId: 'synthesizer', dependsOn: ['research_1', 'code_1'] },
            ],
          });
          await executeDag(
            fastNodes,
            async (node) =>
              executeSpecialistNode({
                nodeId: node.id,
                agentId: node.agentId,
                instructions: node.instructions,
                includeUserImages: node.agentId === 'researcher',
              }),
            {
              maxConcurrency: budgetCfg.maxConcurrency,
              signal: runController.signal,
              shouldStop: () => !budget.checkBeforeCall().ok,
            },
          );
        } else {
          channel.push({
            type: 'plan',
            runId,
            mode: 'parallel',
            nodes: [
              { id: 'plan_1', title: 'Decompose into parallel DAG', agentId: 'planner', dependsOn: [] },
            ],
          });

          const planRes = await executeSpecialistNode({
            nodeId: 'plan_1',
            agentId: 'planner',
            instructions: 'Break the user request into 2-4 acyclic DAG subtasks for researcher/coder/critic.',
            includeUserImages: containsImages,
          });

          if (runController.signal.aborted) {
            channel.push({ type: 'done', finishReason: 'aborted' });
            return;
          }

          let workerNodes: DagNodeSpec[] = [];
          const planned = planRes.structured as { tasks?: DagNodeSpec[] } | undefined;
          if (planRes.ok && planned?.tasks?.length) {
            try {
              workerNodes = validateAndSortDag(planned.tasks);
            } catch (dagErr) {
              scratchpad.warnings.push(
                `Planner produced invalid DAG (${dagErr instanceof Error ? dagErr.message : 'cycle'}); using default parallel plan.`,
              );
            }
          }

          if (workerNodes.length === 0) {
            workerNodes = [
              {
                id: 'research_1',
                title: 'Parallel Analysis',
                agentId: 'researcher',
                instructions: 'Analyze constraints, architecture, and risks.',
                dependsOn: [],
              },
              {
                id: 'code_1',
                title: 'Parallel Implementation',
                agentId: 'coder',
                instructions: 'Produce concrete implementation and code examples.',
                dependsOn: [],
              },
              {
                id: 'critic_1',
                title: 'Independent Audit',
                agentId: 'critic',
                instructions: 'Review analysis and code independently.',
                dependsOn: ['research_1', 'code_1'],
              },
            ];
          }

          channel.push({
            type: 'plan',
            runId,
            mode: 'parallel',
            nodes: [
              ...workerNodes,
              {
                id: 'synth_1',
                title: 'Synthesize Final Answer',
                agentId: 'synthesizer',
                dependsOn: workerNodes.map((w) => w.id),
              },
            ],
          });

          let firstAuthorModel: string | undefined;
          await executeDag(
            workerNodes,
            async (node) => {
              const res = await executeSpecialistNode({
                nodeId: node.id,
                agentId: node.agentId,
                instructions: node.instructions,
                includeUserImages: node.agentId === 'researcher',
                excludeModelIds:
                  node.agentId === 'critic' && firstAuthorModel ? [firstAuthorModel] : [],
              });
              if (node.agentId === 'coder' && !firstAuthorModel) {
                firstAuthorModel = res.modelUsed;
              }
              return res;
            },
            {
              maxConcurrency: budgetCfg.maxConcurrency,
              signal: runController.signal,
              shouldStop: () => !budget.checkBeforeCall().ok,
            },
          );
        }
      } else if (effectiveMode === 'debate') {
        const enabledModels = deps.registry
          .listAll()
          .filter((m) => m.enabled && deps.keyRegistry.hasAvailableKey(m.config.id))
          .slice(0, 3);

        const debaterNodes: DagNodeSpec[] = enabledModels.map((m, idx) => ({
          id: `debate_${idx + 1}`,
          title: `Perspective: ${m.adapter.displayName}`,
          agentId: idx % 2 === 0 ? 'researcher' : 'coder',
          instructions:
            'Provide your strongest independent analysis and solution proposal for the user request.',
          dependsOn: [],
          preferredModelOverride: m.config.id,
        }));

        const judgeNode: DagNodeSpec = {
          id: 'critic_judge',
          title: 'Debate Judge & Evaluation',
          agentId: 'critic',
          instructions: 'Compare all debate proposals, score trade-offs, and identify the strongest synthesis.',
          dependsOn: debaterNodes.map((d) => d.id),
        };

        channel.push({
          type: 'plan',
          runId,
          mode: 'debate',
          nodes: [
            ...debaterNodes,
            judgeNode,
            { id: 'synth_1', title: 'Final Consensus', agentId: 'synthesizer', dependsOn: ['critic_judge'] },
          ],
        });

        await executeDag(
          [...debaterNodes, judgeNode],
          async (node) =>
            executeSpecialistNode({
              nodeId: node.id,
              agentId: node.agentId,
              instructions: node.instructions,
              preferredModelOverride: node.preferredModelOverride,
              includeUserImages: true,
            }),
          {
            maxConcurrency: budgetCfg.maxConcurrency,
            signal: runController.signal,
            shouldStop: () => !budget.checkBeforeCall().ok,
          },
        );
      } else if (effectiveMode === 'writer-critic') {
        channel.push({
          type: 'plan',
          runId,
          mode: 'writer-critic',
          nodes: [
            { id: 'writer_1', title: 'Draft & Revise Loop', agentId: 'coder', dependsOn: [] },
            { id: 'critic_1', title: 'Independent Critic', agentId: 'critic', dependsOn: ['writer_1'] },
            { id: 'synth_1', title: 'Final Answer', agentId: 'synthesizer', dependsOn: ['critic_1'] },
          ],
        });

        let lastAuthorModel: string | undefined;
        while (budget.incrementLoopIteration()) {
          if (runController.signal.aborted || !budget.checkBeforeCall().ok) break;
          const iter = budget.getSnapshot().loopIterations;

          const writerRes = await executeSpecialistNode({
            nodeId: `writer_${iter}`,
            agentId: 'coder',
            instructions:
              iter === 1
                ? 'Produce a thorough, accurate draft solving the user request.'
                : 'Revise your solution addressing every issue raised by the critic.',
          });
          if (!writerRes.ok) break;
          lastAuthorModel = writerRes.modelUsed;

          if (runController.signal.aborted || !budget.checkBeforeCall().ok) break;

          const criticRes = await executeSpecialistNode({
            nodeId: `critic_${iter}`,
            agentId: 'critic',
            instructions: 'Audit the latest draft strictly. Approve only if accurate, complete, and secure.',
            excludeModelIds: lastAuthorModel ? [lastAuthorModel] : [],
          });

          const review = criticRes.structured as { approved?: boolean } | undefined;
          if (!criticRes.ok || review?.approved) {
            break;
          }
        }
      } else if (effectiveMode === 'deep-research') {
        channel.push({
          type: 'plan',
          runId,
          mode: 'deep-research',
          nodes: [
            { id: 'plan_research', title: 'Research Scope & Queries', agentId: 'planner', dependsOn: [] },
            { id: 'research_1', title: 'Primary Evidence & Sources', agentId: 'researcher', dependsOn: ['plan_research'] },
            { id: 'research_2', title: 'Counterpoints & Verification', agentId: 'researcher', dependsOn: ['plan_research'] },
            { id: 'critic_1', title: 'Source & Fact Audit', agentId: 'critic', dependsOn: ['research_1', 'research_2'] },
            { id: 'synth_1', title: 'Citation-Backed Report', agentId: 'synthesizer', dependsOn: ['critic_1'] },
          ],
        });

        const planRes = await executeSpecialistNode({
          nodeId: 'plan_research',
          agentId: 'planner',
          instructions:
            'Decompose this research topic into 2 complementary investigation tasks for "researcher" (include web_search queries and angles). Return valid planner JSON.',
          includeUserImages: containsImages,
        });

        const plannedResearch = (
          (planRes.structured as { tasks?: Array<{ id: string; title: string; agentId: AgentId; instructions: string }> })
            ?.tasks ?? []
        )
          .filter((t) => t.agentId === 'researcher')
          .slice(0, 3);

        const researchNodes: DagNodeSpec[] =
          plannedResearch.length >= 2
            ? plannedResearch.map((t, i) => ({
                id: `research_${i + 1}`,
                title: t.title,
                agentId: 'researcher' as const,
                instructions: `${t.instructions}\nUse web_search / fetch_url tools when helpful and populate citations[].`,
                dependsOn: [],
              }))
            : [
                {
                  id: 'research_1',
                  title: 'Primary Evidence & Architecture',
                  agentId: 'researcher',
                  instructions:
                    'Investigate primary facts, authoritative documentation, and core mechanisms using web_search/fetch_url when needed. Populate citations[].',
                  dependsOn: [],
                },
                {
                  id: 'research_2',
                  title: 'Trade-offs, Counterpoints & Edge Cases',
                  agentId: 'researcher',
                  instructions:
                    'Investigate benchmarks, limitations, alternatives, and security/reliability edge cases using web_search when needed. Populate citations[].',
                  dependsOn: [],
                },
              ];

        const researchResults = await executeDag(
          researchNodes,
          async (node) =>
            executeSpecialistNode({
              nodeId: node.id,
              agentId: 'researcher',
              instructions: node.instructions,
              includeUserImages: containsImages,
            }),
          {
            maxConcurrency: budgetCfg.maxConcurrency,
            signal: runController.signal,
            shouldStop: () => !budget.checkBeforeCall().ok,
          },
        );

        const primaryModelUsed = Array.from(researchResults.values()).find((r) => r.modelUsed)?.modelUsed;

        await executeSpecialistNode({
          nodeId: 'critic_1',
          agentId: 'critic',
          instructions:
            'Audit all gathered research findings and citations for gaps, unsupported claims, contradictions, or bias.',
          excludeModelIds: primaryModelUsed ? [primaryModelUsed] : [],
        });
      }

      if (runController.signal.aborted) {
        channel.push({ type: 'done', finishReason: 'aborted' });
        return;
      }

      // Final synthesis streams straight into the main assistant response
      const synthRes = await executeSpecialistNode({
        nodeId: 'synth_1',
        agentId: 'synthesizer',
        instructions:
          effectiveMode === 'deep-research'
            ? 'Synthesize a structured Deep Research report with clear sections, inline Markdown links [Title](url) from gathered citations, and a final Sources list.'
            : 'Deliver the final comprehensive answer for the user based on the verified specialist outputs in the scratchpad.',
        streamToFinal: true,
      });

      if (runController.signal.aborted) {
        channel.push({ type: 'done', finishReason: 'aborted' });
        return;
      }

      if (!synthRes.ok && !synthRes.rawText.trim()) {
        // Critical failure fallback: return partial specialist results cleanly
        const partialSummary = Object.values(scratchpad.stepOutputs)
          .map((s) => `- **${s.agentId}**: ${s.summary}`)
          .join('\n');

        if (partialSummary) {
          channel.push({
            type: 'notice',
            code: 'CONTEXT_TRIMMED',
            message: 'Final synthesizer failed or hit budget limits; returning partial specialist findings.',
          });
          channel.push({
            type: 'delta',
            text: `### Partial Multi-Agent Summary\n\n${partialSummary}\n\n${scratchpad.warnings.length ? `> **Notes**: ${scratchpad.warnings.join(' | ')}` : ''}`,
          });
          channel.push({ type: 'done', finishReason: 'stop' });
        } else {
          const hitTimeout = scratchpad.warnings.some((w) => w.includes('Wall-time budget'));
          channel.push({
            type: 'error',
            code: hitTimeout ? 'TIMEOUT' : synthRes.errorCode || 'UNKNOWN',
            message:
              scratchpad.warnings[0] ||
              synthRes.errorMessage ||
              'Multi-agent orchestration could not produce a response.',
            retryable: true,
          });
          channel.push({ type: 'done', finishReason: 'error' });
        }
        return;
      }

      if (!synthRes.ok) {
        channel.push({
          type: 'error',
          code: synthRes.errorCode ?? 'NETWORK',
          message:
            synthRes.errorMessage ||
            'Synthesizer stream was interrupted mid-generation before completion.',
          retryable: true,
          partialText: synthRes.rawText,
        });
        channel.push({ type: 'done', finishReason: 'error' });
        return;
      }

      if (scratchpad.generatedArtifacts.length > 0 && !synthRes.rawText.includes('data:image/')) {
        channel.push({
          type: 'delta',
          text: `\n\n${scratchpad.generatedArtifacts.join('\n\n')}`,
        });
      }

      const snap = budget.getSnapshot();
      channel.push({
        type: 'usage',
        inputTokens: snap.inputTokensUsed,
        outputTokens: snap.outputTokensUsed,
      });
      channel.push({ type: 'done', finishReason: 'stop' });
    } catch (err) {
      if (runController.signal.aborted) {
        channel.push({ type: 'done', finishReason: 'aborted' });
      } else {
        const msg = redactSecrets(
          err instanceof Error ? err.message : 'Orchestration failed unexpectedly.',
        );
        channel.push({
          type: 'error',
          code: 'UNKNOWN',
          message: msg,
          retryable: true,
        });
        channel.push({ type: 'done', finishReason: 'error' });
      }
    } finally {
      channel.close();
    }
  };

  const workerPromise = runWorkerOrchestration();
  try {
    for await (const ev of channel) {
      yield ev;
    }
    await workerPromise;
  } finally {
    deps.killSwitch.unregisterRun(runId);
    req.signal.removeEventListener('abort', onClientAbort);
  }
}

import type {
  BudgetOverrideSettings,
  BudgetSnapshot,
  KeyHealthSnapshot,
  KillSwitchStatus,
  OrchestrationMode,
  PublicAgentInfo,
  PublicModelInfo,
  ThinkingDepth,
} from '../types/chat';

export interface ApiContentPart {
  type: 'text';
  text: string;
}
export interface ApiImagePart {
  type: 'image';
  mimeType: string;
  dataBase64: string;
}

export interface ApiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: Array<ApiContentPart | ApiImagePart>;
}

export interface ChatStreamRequest {
  modelId: string;
  mode?: OrchestrationMode;
  depth?: ThinkingDepth;
  budget?: Partial<BudgetOverrideSettings>;
  messages: ApiChatMessage[];
  system?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface StreamCallbacks {
  onStart?: (model: string) => void;
  onReasoning?: (text: string) => void;
  onDelta: (text: string) => void;
  onUsage?: (usage: { inputTokens?: number; outputTokens?: number }) => void;
  onNotice?: (notice: { code: string; message: string; droppedCount?: number }) => void;
  onPlan?: (ev: {
    runId: string;
    mode: OrchestrationMode;
    nodes: Array<{ id: string; title: string; agentId: string; dependsOn: string[] }>;
  }) => void;
  onAgentStart?: (ev: {
    runId: string;
    nodeId: string;
    agentId: string;
    role: string;
    modelId: string;
    keyId: string;
  }) => void;
  onAgentDelta?: (ev: { runId: string; nodeId: string; agentId: string; text: string }) => void;
  onAgentDone?: (ev: {
    runId: string;
    nodeId: string;
    agentId: string;
    modelId: string;
    keyId: string;
    inputHash: string;
    tokens: number;
    latencyMs: number;
    repaired: boolean;
    outcome: 'done' | 'repaired' | 'fallback';
    outputSummary: string;
    structuredOutput?: unknown;
  }) => void;
  onAgentError?: (ev: {
    runId: string;
    nodeId: string;
    agentId: string;
    modelId: string;
    code: string;
    message: string;
    critical: boolean;
    latencyMs: number;
  }) => void;
  onBudgetUpdate?: (ev: { runId: string; budget: BudgetSnapshot }) => void;
  onDone: (finishReason: 'stop' | 'length' | 'error' | 'aborted') => void;
  onError: (err: {
    code: string;
    message: string;
    retryable: boolean;
    partialText?: string;
  }) => void;
}

export async function fetchModels(): Promise<{ mockMode: boolean; models: PublicModelInfo[] }> {
  const res = await fetch('/api/models', { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Failed to load models (${res.status})`);
  }
  return (await res.json()) as { mockMode: boolean; models: PublicModelInfo[] };
}

export async function fetchAgentsOverview(): Promise<{
  agents: PublicAgentInfo[];
  killSwitch: KillSwitchStatus;
  keyHealth: KeyHealthSnapshot[];
}> {
  const res = await fetch('/api/agents', { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Failed to load agent overview (${res.status})`);
  }
  return (await res.json()) as {
    agents: PublicAgentInfo[];
    killSwitch: KillSwitchStatus;
    keyHealth: KeyHealthSnapshot[];
  };
}

export async function fetchKeyHealth(): Promise<{
  keyPoolEnabled: boolean;
  killSwitch: KillSwitchStatus;
  keys: KeyHealthSnapshot[];
}> {
  const res = await fetch('/api/agents/health', { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Failed to load key health (${res.status})`);
  }
  return (await res.json()) as {
    keyPoolEnabled: boolean;
    killSwitch: KillSwitchStatus;
    keys: KeyHealthSnapshot[];
  };
}

export async function resetKeyHealthApi(keyId?: string): Promise<KeyHealthSnapshot[]> {
  const res = await fetch('/api/agents/health/reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(keyId ? { keyId } : {}),
  });
  if (!res.ok) {
    throw new Error(`Failed to reset key health (${res.status})`);
  }
  const data = (await res.json()) as { keys: KeyHealthSnapshot[] };
  return data.keys;
}

export async function setKillSwitchApi(
  active: boolean,
  reason?: string,
): Promise<KillSwitchStatus> {
  const res = await fetch('/api/agents/kill-switch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ active, ...(reason ? { reason } : {}) }),
  });
  if (!res.ok) {
    throw new Error(`Failed to update kill switch (${res.status})`);
  }
  const data = (await res.json()) as { killSwitch: KillSwitchStatus };
  return data.killSwitch;
}

export async function generateChatTitle(params: {
  userText: string;
  assistantText?: string;
  preferredModelId?: string;
}): Promise<string> {
  const res = await fetch('/api/title', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw new Error('Title request failed');
  }
  const data = (await res.json()) as { title: string };
  return data.title;
}

export async function streamChat(
  req: ChatStreamRequest,
  callbacks: StreamCallbacks,
  signal: AbortSignal,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
      signal,
    });
  } catch (err) {
    if (signal.aborted) {
      callbacks.onDone('aborted');
      return;
    }
    callbacks.onError({
      code: 'NETWORK',
      message:
        err instanceof Error
          ? `Could not reach local server: ${err.message}`
          : 'Network error connecting to local server.',
      retryable: true,
    });
    callbacks.onDone('error');
    return;
  }

  if (!response.ok) {
    let code = 'BAD_REQUEST';
    let message = `Server returned HTTP ${response.status}`;
    try {
      const json = (await response.json()) as { error?: { code?: string; message?: string } };
      if (json.error?.code) code = json.error.code;
      if (json.error?.message) message = json.error.message;
    } catch {
      // Keep status message
    }
    callbacks.onError({
      code,
      message,
      retryable: response.status === 429 || response.status >= 500,
    });
    callbacks.onDone('error');
    return;
  }

  if (!response.body) {
    callbacks.onError({
      code: 'NETWORK',
      message: 'Server response did not contain a readable SSE stream.',
      retryable: true,
    });
    callbacks.onDone('error');
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let buffer = '';
  let currentEvent = 'message';
  let dataLines: string[] = [];
  let sawDone = false;
  let sawError = false;

  const dispatchFrame = (event: string, data: string) => {
    if (!data) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }

    const evType = typeof parsed.type === 'string' ? parsed.type : event;
    switch (evType) {
      case 'ping':
        break;
      case 'start':
        callbacks.onStart?.(typeof parsed.model === 'string' ? parsed.model : req.modelId);
        break;
      case 'reasoning':
        if (typeof parsed.text === 'string' && parsed.text.length > 0) {
          callbacks.onReasoning?.(parsed.text);
        }
        break;
      case 'delta':
        if (typeof parsed.text === 'string' && parsed.text.length > 0) {
          callbacks.onDelta(parsed.text);
        }
        break;
      case 'plan':
        callbacks.onPlan?.(parsed as unknown as Parameters<NonNullable<StreamCallbacks['onPlan']>>[0]);
        break;
      case 'agent_start':
        callbacks.onAgentStart?.(
          parsed as unknown as Parameters<NonNullable<StreamCallbacks['onAgentStart']>>[0],
        );
        break;
      case 'agent_delta':
        callbacks.onAgentDelta?.(
          parsed as unknown as Parameters<NonNullable<StreamCallbacks['onAgentDelta']>>[0],
        );
        break;
      case 'agent_done':
        callbacks.onAgentDone?.(
          parsed as unknown as Parameters<NonNullable<StreamCallbacks['onAgentDone']>>[0],
        );
        break;
      case 'agent_error':
        callbacks.onAgentError?.(
          parsed as unknown as Parameters<NonNullable<StreamCallbacks['onAgentError']>>[0],
        );
        break;
      case 'budget_update':
        callbacks.onBudgetUpdate?.(
          parsed as unknown as Parameters<NonNullable<StreamCallbacks['onBudgetUpdate']>>[0],
        );
        break;
      case 'usage':
        callbacks.onUsage?.({
          inputTokens: typeof parsed.inputTokens === 'number' ? parsed.inputTokens : undefined,
          outputTokens: typeof parsed.outputTokens === 'number' ? parsed.outputTokens : undefined,
        });
        break;
      case 'notice':
        callbacks.onNotice?.({
          code: typeof parsed.code === 'string' ? parsed.code : 'NOTICE',
          message: typeof parsed.message === 'string' ? parsed.message : '',
          droppedCount: typeof parsed.droppedCount === 'number' ? parsed.droppedCount : undefined,
        });
        break;
      case 'error':
        sawError = true;
        callbacks.onError({
          code: typeof parsed.code === 'string' ? parsed.code : 'UNKNOWN',
          message: typeof parsed.message === 'string' ? parsed.message : 'Stream error occurred.',
          retryable: Boolean(parsed.retryable),
          partialText: typeof parsed.partialText === 'string' ? parsed.partialText : undefined,
        });
        break;
      case 'done': {
        sawDone = true;
        const reason = parsed.finishReason;
        if (reason === 'stop' || reason === 'length' || reason === 'error' || reason === 'aborted') {
          callbacks.onDone(reason);
        } else {
          callbacks.onDone('stop');
        }
        break;
      }
    }
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') {
      if (dataLines.length > 0) {
        dispatchFrame(currentEvent, dataLines.join('\n'));
      }
      currentEvent = 'message';
      dataLines = [];
      return;
    }
    if (line.startsWith(':')) return;
    const colonIdx = line.indexOf(':');
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') currentEvent = value || 'message';
    if (field === 'data') dataLines.push(value);
  };

  try {
    while (true) {
      if (signal.aborted) {
        if (!sawDone) callbacks.onDone('aborted');
        return;
      }

      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        const lines = buffer.split('\n');
        for (const l of lines) processLine(l);
        if (dataLines.length > 0) {
          dispatchFrame(currentEvent, dataLines.join('\n'));
        }
        break;
      }

      if (value) {
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 1);
          processLine(line);
        }
      }
    }

    if (signal.aborted) {
      if (!sawDone) callbacks.onDone('aborted');
      return;
    }

    if (!sawDone && !sawError) {
      callbacks.onError({
        code: 'NETWORK',
        message: 'Connection closed unexpectedly mid-stream (server restarted or network lost).',
        retryable: true,
      });
      callbacks.onDone('error');
    }
  } catch (err) {
    if (signal.aborted) {
      if (!sawDone) callbacks.onDone('aborted');
      return;
    }
    callbacks.onError({
      code: 'NETWORK',
      message:
        err instanceof Error
          ? `Stream interrupted: ${err.message}`
          : 'Network connection lost mid-stream.',
      retryable: true,
    });
    callbacks.onDone('error');
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel error
    }
  }
}

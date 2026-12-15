import { DEFAULT_SETTINGS, ROOT_PARENT_KEY } from './constants';
import { sanitizeFilename } from './sanitize';
import { normalizeSettings } from './storage';
import type {
  AppSettings,
  Conversation,
  MemoryEntry,
  PersonaPreset,
  ProjectWorkspace,
  PromptTemplate,
  StoredMessage,
} from '../types/chat';

export interface ExportBundle {
  version: 1;
  exportedAt: string;
  conversations: Conversation[];
  settings?: AppSettings;
}

export function buildExportBundle(
  conversations: Conversation[],
  settings: AppSettings,
): ExportBundle {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    conversations,
    settings,
  };
}

export function triggerJsonDownload(bundle: ExportBundle): void {
  const json = JSON.stringify(bundle, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const a = document.createElement('a');
  a.href = url;
  a.download = `claude-local-chats-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function normalizeImportedMessage(raw: unknown): StoredMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.id !== 'string' || (m.role !== 'user' && m.role !== 'assistant')) {
    return null;
  }
  const status =
    m.status === 'streaming'
      ? 'interrupted'
      : m.status === 'complete' ||
          m.status === 'stopped' ||
          m.status === 'interrupted' ||
          m.status === 'error' ||
          m.status === 'empty'
        ? m.status
        : 'complete';

  const attachments = Array.isArray(m.attachments)
    ? m.attachments
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .map((a) => ({
          id: typeof a.id === 'string' ? a.id : crypto.randomUUID(),
          kind: a.kind === 'image' ? ('image' as const) : ('text' as const),
          name: sanitizeFilename(typeof a.name === 'string' ? a.name : 'attachment'),
          mimeType: typeof a.mimeType === 'string' ? a.mimeType : 'text/plain',
          sizeBytes: typeof a.sizeBytes === 'number' ? a.sizeBytes : 0,
          dataBase64: typeof a.dataBase64 === 'string' ? a.dataBase64 : undefined,
          previewUrl:
            typeof a.previewUrl === 'string' && a.previewUrl.startsWith('data:image/')
              ? a.previewUrl
              : undefined,
          extractedText: typeof a.extractedText === 'string' ? a.extractedText : undefined,
        }))
    : undefined;

  return {
    id: m.id,
    parentId: typeof m.parentId === 'string' ? m.parentId : null,
    role: m.role,
    text: typeof m.text === 'string' ? m.text : '',
    ...(typeof m.reasoningText === 'string' ? { reasoningText: m.reasoningText } : {}),
    ...(m.agentTrace && typeof m.agentTrace === 'object'
      ? { agentTrace: m.agentTrace as StoredMessage['agentTrace'] }
      : {}),
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
    modelId: typeof m.modelId === 'string' ? m.modelId : undefined,
    modelDisplayName: typeof m.modelDisplayName === 'string' ? m.modelDisplayName : undefined,
    status,
    finishReason:
      m.finishReason === 'stop' ||
      m.finishReason === 'length' ||
      m.finishReason === 'error' ||
      m.finishReason === 'aborted'
        ? m.finishReason
        : undefined,
    notices: Array.isArray(m.notices)
      ? m.notices.filter((n): n is string => typeof n === 'string')
      : undefined,
    usage:
      m.usage && typeof m.usage === 'object'
        ? {
            inputTokens:
              typeof (m.usage as Record<string, unknown>).inputTokens === 'number'
                ? ((m.usage as Record<string, unknown>).inputTokens as number)
                : undefined,
            outputTokens:
              typeof (m.usage as Record<string, unknown>).outputTokens === 'number'
                ? ((m.usage as Record<string, unknown>).outputTokens as number)
                : undefined,
          }
        : undefined,
    feedback: m.feedback === 'up' || m.feedback === 'down' ? m.feedback : null,
    compareGroupId: typeof m.compareGroupId === 'string' ? m.compareGroupId : undefined,
    createdAt: typeof m.createdAt === 'number' ? m.createdAt : Date.now(),
    updatedAt: typeof m.updatedAt === 'number' ? m.updatedAt : Date.now(),
  };
}

export function parseImportJson(rawText: string): {
  conversations: Conversation[];
  settings?: AppSettings;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid backup format.');
  }

  const obj = parsed as Record<string, unknown>;
  const rawList = Array.isArray(obj.conversations)
    ? obj.conversations
    : Array.isArray(parsed)
      ? parsed
      : null;

  if (!rawList) {
    throw new Error('Backup JSON must include a "conversations" array.');
  }

  const conversations: Conversation[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    if (typeof c.id !== 'string') continue;

    const rawMessages = (c.messages && typeof c.messages === 'object' ? c.messages : {}) as Record<
      string,
      unknown
    >;
    const messages: Record<string, StoredMessage> = {};
    for (const [key, val] of Object.entries(rawMessages)) {
      const normalized = normalizeImportedMessage(val);
      if (normalized) {
        messages[key] = normalized;
      }
    }

    const selectedChildByParent: Record<string, string> = {};
    if (c.selectedChildByParent && typeof c.selectedChildByParent === 'object') {
      for (const [k, v] of Object.entries(c.selectedChildByParent as Record<string, unknown>)) {
        if (typeof v === 'string') {
          selectedChildByParent[k] = v;
        }
      }
    }

    conversations.push({
      id: c.id,
      title: typeof c.title === 'string' && c.title.trim() ? c.title.trim().slice(0, 120) : 'Imported Chat',
      pinned: Boolean(c.pinned),
      selectedModelId: typeof c.selectedModelId === 'string' ? c.selectedModelId : 'model-a',
      orchestrationMode:
        c.orchestrationMode === 'single' ||
        c.orchestrationMode === 'auto' ||
        c.orchestrationMode === 'pipeline' ||
        c.orchestrationMode === 'parallel' ||
        c.orchestrationMode === 'debate' ||
        c.orchestrationMode === 'writer-critic' ||
        c.orchestrationMode === 'deep-research'
          ? c.orchestrationMode
          : 'single',
      ...(c.thinkingDepth === 'fast' ||
      c.thinkingDepth === 'balanced' ||
      c.thinkingDepth === 'deep'
        ? { thinkingDepth: c.thinkingDepth }
        : {}),
      compareMode: Boolean(c.compareMode),
      ...(typeof c.projectId === 'string' ? { projectId: c.projectId } : {}),
      ...(typeof c.personaId === 'string' ? { personaId: c.personaId } : {}),
      draft: typeof c.draft === 'string' ? c.draft : '',
      selectedChildByParent,
      messages,
      createdAt: typeof c.createdAt === 'number' ? c.createdAt : Date.now(),
      updatedAt: typeof c.updatedAt === 'number' ? c.updatedAt : Date.now(),
    });
  }

  let settings: AppSettings | undefined;
  if (obj.settings && typeof obj.settings === 'object') {
    const s = obj.settings as Record<string, unknown>;
    const partial: Partial<AppSettings> = {
      systemPrompt:
        typeof s.systemPrompt === 'string' && s.systemPrompt.trim()
          ? s.systemPrompt
          : DEFAULT_SETTINGS.systemPrompt,
      temperature:
        typeof s.temperature === 'number' && s.temperature >= 0 && s.temperature <= 2
          ? s.temperature
          : DEFAULT_SETTINGS.temperature,
      maxTokens:
        typeof s.maxTokens === 'number' && s.maxTokens >= 1 && s.maxTokens <= 200000
          ? Math.floor(s.maxTokens)
          : DEFAULT_SETTINGS.maxTokens,
      theme:
        s.theme === 'light' || s.theme === 'dark' || s.theme === 'system'
          ? s.theme
          : DEFAULT_SETTINGS.theme,
    };

    if (Array.isArray(s.projects)) {
      partial.projects = s.projects.filter(
        (p): p is ProjectWorkspace =>
          Boolean(p && typeof p === 'object' && typeof (p as ProjectWorkspace).id === 'string'),
      );
    }
    if (typeof s.activeProjectId === 'string' || s.activeProjectId === null) {
      partial.activeProjectId = s.activeProjectId as string | null;
    }
    if (Array.isArray(s.personas)) {
      partial.personas = s.personas.filter(
        (p): p is PersonaPreset =>
          Boolean(p && typeof p === 'object' && typeof (p as PersonaPreset).id === 'string'),
      );
    }
    if (typeof s.activePersonaId === 'string') {
      partial.activePersonaId = s.activePersonaId;
    }
    if (Array.isArray(s.memories)) {
      partial.memories = s.memories.filter(
        (m): m is MemoryEntry =>
          Boolean(m && typeof m === 'object' && typeof (m as MemoryEntry).id === 'string'),
      );
    }
    if (typeof s.memoryEnabled === 'boolean') {
      partial.memoryEnabled = s.memoryEnabled;
    }
    if (Array.isArray(s.promptTemplates)) {
      partial.promptTemplates = s.promptTemplates.filter(
        (t): t is PromptTemplate =>
          Boolean(t && typeof t === 'object' && typeof (t as PromptTemplate).id === 'string'),
      );
    }
    if (Array.isArray(s.compareModelIds) && s.compareModelIds.length === 2) {
      partial.compareModelIds = [String(s.compareModelIds[0]), String(s.compareModelIds[1])];
    }
    if (s.budgetOverrides && typeof s.budgetOverrides === 'object') {
      const b = s.budgetOverrides as Record<string, unknown>;
      partial.budgetOverrides = {
        maxAgentCalls:
          typeof b.maxAgentCalls === 'number'
            ? Math.min(20, Math.max(1, Math.floor(b.maxAgentCalls)))
            : DEFAULT_SETTINGS.budgetOverrides.maxAgentCalls,
        maxTotalTokens:
          typeof b.maxTotalTokens === 'number'
            ? Math.min(1_000_000, Math.max(500, Math.floor(b.maxTotalTokens)))
            : DEFAULT_SETTINGS.budgetOverrides.maxTotalTokens,
        maxWallTimeMs:
          typeof b.maxWallTimeMs === 'number'
            ? Math.min(600_000, Math.max(2000, Math.floor(b.maxWallTimeMs)))
            : DEFAULT_SETTINGS.budgetOverrides.maxWallTimeMs,
        maxLoopIterations:
          typeof b.maxLoopIterations === 'number'
            ? Math.min(5, Math.max(1, Math.floor(b.maxLoopIterations)))
            : DEFAULT_SETTINGS.budgetOverrides.maxLoopIterations,
        maxConcurrency:
          typeof b.maxConcurrency === 'number'
            ? Math.min(8, Math.max(1, Math.floor(b.maxConcurrency)))
            : DEFAULT_SETTINGS.budgetOverrides.maxConcurrency,
      };
    }

    settings = normalizeSettings(partial);
  }

  return { conversations, settings };
}

export function buildConversationMarkdown(conversation: Conversation): string {
  const lines: string[] = [
    `# ${conversation.title}`,
    '',
    `- **Model:** ${conversation.selectedModelId}`,
    `- **Mode:** ${conversation.orchestrationMode ?? 'single'}`,
    `- **Exported:** ${new Date().toISOString()}`,
    '',
    '---',
    '',
  ];

  // Walk active branch
  const childrenByParent = new Map<string, StoredMessage[]>();
  for (const msg of Object.values(conversation.messages)) {
    const key = msg.parentId ?? ROOT_PARENT_KEY;
    const list = childrenByParent.get(key) ?? [];
    list.push(msg);
    childrenByParent.set(key, list);
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.createdAt - b.createdAt);
  }

  let parentKey: string = ROOT_PARENT_KEY;
  const visited = new Set<string>();
  while (!visited.has(parentKey)) {
    visited.add(parentKey);
    const siblings = childrenByParent.get(parentKey);
    if (!siblings || siblings.length === 0) break;
    const chosenId = conversation.selectedChildByParent[parentKey];
    const msg = siblings.find((s) => s.id === chosenId) ?? siblings[siblings.length - 1];
    if (!msg) break;

    const header =
      msg.role === 'user'
        ? '## User'
        : `## Assistant (${msg.modelDisplayName ?? msg.modelId ?? 'Model'})`;
    lines.push(header, '');
    if (msg.reasoningText?.trim()) {
      lines.push('<details>', '<summary>Thinking Process</summary>', '', msg.reasoningText.trim(), '', '</details>', '');
    }
    if (msg.attachments && msg.attachments.length > 0) {
      lines.push(
        `*Attachments:* ${msg.attachments.map((a) => `${a.name} (${a.kind})`).join(', ')}`,
        '',
      );
    }
    lines.push(msg.text || '*[Empty response]*', '');
    parentKey = msg.id;
  }

  return lines.join('\n');
}

export function triggerMarkdownDownload(conversation: Conversation): void {
  const md = buildConversationMarkdown(conversation);
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const slug = sanitizeFilename(conversation.title).replace(/\s+/g, '-').toLowerCase() || 'chat';
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug.slice(0, 48)}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

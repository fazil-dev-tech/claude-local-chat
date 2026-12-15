import { DEFAULT_SETTINGS } from './constants';
import { sanitizeFilename } from './sanitize';
import type { AppSettings, Conversation, StoredMessage } from '../types/chat';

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
        c.orchestrationMode === 'writer-critic'
          ? c.orchestrationMode
          : 'single',
      compareMode: Boolean(c.compareMode),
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
    settings = {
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
  }

  return { conversations, settings };
}

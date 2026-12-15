import { DEFAULT_SETTINGS } from './constants';
import type { AppSettings, Conversation } from '../types/chat';

const DB_NAME = 'claude-local-chat';
const DB_VERSION = 1;
const STORE_CONVERSATIONS = 'conversations';
const STORE_SETTINGS = 'settings';

const LS_CONVERSATIONS_KEY = 'claude_local_conversations_v1';
const LS_SETTINGS_KEY = 'claude_local_settings_v1';

type QuotaListener = () => void;
const quotaListeners = new Set<QuotaListener>();

export function onStorageQuotaExceeded(listener: QuotaListener): () => void {
  quotaListeners.add(listener);
  return () => quotaListeners.delete(listener);
}

function notifyQuotaExceeded(): void {
  for (const listener of quotaListeners) {
    listener();
  }
}

export function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return true;
  }
  if (e.code === 22 || e.code === 1014) {
    return true;
  }
  if (typeof e.message === 'string' && e.message.toLowerCase().includes('quota')) {
    return true;
  }
  return false;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let useLocalStorageFallback = false;

function openDb(): Promise<IDBDatabase> {
  if (useLocalStorageFallback || typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_CONVERSATIONS)) {
          db.createObjectStore(STORE_CONVERSATIONS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
          db.createObjectStore(STORE_SETTINGS);
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        useLocalStorageFallback = true;
        dbPromise = null;
        reject(request.error ?? new Error('Failed to open IndexedDB'));
      };
    } catch (err) {
      useLocalStorageFallback = true;
      dbPromise = null;
      reject(err);
    }
  });

  return dbPromise;
}

function lsReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function lsWriteJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    if (isQuotaError(err)) {
      notifyQuotaExceeded();
    }
    throw err;
  }
}

/**
 * Transitions any message left in 'streaming' state (e.g. from page refresh/crash)
 * into 'interrupted' so the user sees partial output with Retry / Continue options.
 */
function repairInterruptedStreams(conv: Conversation): { repaired: Conversation; changed: boolean } {
  let changed = false;
  const updatedMessages = { ...conv.messages };
  for (const [id, msg] of Object.entries(updatedMessages)) {
    if (msg.status === 'streaming') {
      changed = true;
      updatedMessages[id] = {
        ...msg,
        status: 'interrupted',
        finishReason: 'error',
        error: {
          code: 'NETWORK',
          message: 'Response interrupted (page reloaded before stream completed).',
          retryable: true,
        },
        updatedAt: Date.now(),
      };
    }
  }
  return {
    repaired: changed ? { ...conv, messages: updatedMessages } : conv,
    changed,
  };
}

export async function loadAllConversations(): Promise<Conversation[]> {
  let list: Conversation[];

  try {
    const db = await openDb();
    list = await new Promise<Conversation[]>((resolve, reject) => {
      const tx = db.transaction(STORE_CONVERSATIONS, 'readonly');
      const store = tx.objectStore(STORE_CONVERSATIONS);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as Conversation[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    useLocalStorageFallback = true;
    list = lsReadJson<Conversation[]>(LS_CONVERSATIONS_KEY, []);
  }

  const repairedList: Conversation[] = [];
  for (const conv of list) {
    const { repaired, changed } = repairInterruptedStreams(conv);
    repairedList.push(repaired);
    if (changed) {
      await saveConversation(repaired).catch(() => undefined);
    }
  }

  repairedList.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });

  return repairedList;
}

export async function saveConversation(conversation: Conversation): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CONVERSATIONS, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        if (isQuotaError(tx.error)) notifyQuotaExceeded();
        reject(tx.error);
      };
      tx.onabort = () => {
        if (isQuotaError(tx.error)) notifyQuotaExceeded();
        reject(tx.error ?? new Error('Transaction aborted'));
      };
      tx.objectStore(STORE_CONVERSATIONS).put(conversation);
    });
  } catch (err) {
    if (isQuotaError(err)) {
      notifyQuotaExceeded();
      throw err;
    }
    useLocalStorageFallback = true;
    const existing = lsReadJson<Conversation[]>(LS_CONVERSATIONS_KEY, []);
    const idx = existing.findIndex((c) => c.id === conversation.id);
    if (idx >= 0) {
      existing[idx] = conversation;
    } else {
      existing.unshift(conversation);
    }
    lsWriteJson(LS_CONVERSATIONS_KEY, existing);
  }
}

export async function deleteConversationFromStorage(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CONVERSATIONS, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.objectStore(STORE_CONVERSATIONS).delete(id);
    });
  } catch {
    useLocalStorageFallback = true;
    const existing = lsReadJson<Conversation[]>(LS_CONVERSATIONS_KEY, []);
    lsWriteJson(
      LS_CONVERSATIONS_KEY,
      existing.filter((c) => c.id !== id),
    );
  }
}

export async function saveManyConversations(conversations: Conversation[]): Promise<void> {
  for (const conv of conversations) {
    await saveConversation(conv);
  }
}

export async function clearAllConversationsFromStorage(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CONVERSATIONS, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.objectStore(STORE_CONVERSATIONS).clear();
    });
  } catch {
    // Also clear fallback storage below
  }
  try {
    window.localStorage.removeItem(LS_CONVERSATIONS_KEY);
  } catch {
    // Ignore
  }
}

export function normalizeSettings(stored?: Partial<AppSettings> | null): Required<AppSettings> {
  const s = stored ?? {};
  const personas =
    Array.isArray(s.personas) && s.personas.length > 0
      ? s.personas
      : DEFAULT_SETTINGS.personas;
  const promptTemplates =
    Array.isArray(s.promptTemplates) && s.promptTemplates.length > 0
      ? s.promptTemplates
      : DEFAULT_SETTINGS.promptTemplates;
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    projects: Array.isArray(s.projects) ? s.projects : [],
    activeProjectId: typeof s.activeProjectId === 'string' ? s.activeProjectId : null,
    personas,
    activePersonaId:
      typeof s.activePersonaId === 'string' && personas.some((p) => p.id === s.activePersonaId)
        ? s.activePersonaId
        : DEFAULT_SETTINGS.activePersonaId,
    memories: Array.isArray(s.memories) ? s.memories : [],
    memoryEnabled: typeof s.memoryEnabled === 'boolean' ? s.memoryEnabled : true,
    promptTemplates,
    compareModelIds:
      Array.isArray(s.compareModelIds) && s.compareModelIds.length === 2
        ? [s.compareModelIds[0], s.compareModelIds[1]]
        : [],
    budgetOverrides: {
      ...DEFAULT_SETTINGS.budgetOverrides,
      ...(s.budgetOverrides ?? {}),
    },
  };
}

export async function loadSettings(): Promise<Required<AppSettings>> {
  try {
    const db = await openDb();
    const stored = await new Promise<Partial<AppSettings> | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, 'readonly');
      const req = tx.objectStore(STORE_SETTINGS).get('app');
      req.onsuccess = () => resolve(req.result as Partial<AppSettings> | undefined);
      req.onerror = () => reject(req.error);
    });
    return normalizeSettings(stored);
  } catch {
    const stored = lsReadJson<Partial<AppSettings>>(LS_SETTINGS_KEY, {});
    return normalizeSettings(stored);
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SETTINGS, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        if (isQuotaError(tx.error)) notifyQuotaExceeded();
        reject(tx.error);
      };
      tx.objectStore(STORE_SETTINGS).put(settings, 'app');
    });
  } catch (err) {
    if (isQuotaError(err)) {
      notifyQuotaExceeded();
      throw err;
    }
    lsWriteJson(LS_SETTINGS_KEY, settings);
  }
}

export function getStorageBackendName(): 'indexeddb' | 'localstorage' {
  return useLocalStorageFallback ? 'localstorage' : 'indexeddb';
}

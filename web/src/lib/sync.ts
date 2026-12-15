const CHANNEL_NAME = 'claude-local-chat-sync';
const STORAGE_PING_KEY = 'claude_local_sync_ping';

export type SyncEventInput =
  | { type: 'conversations_changed'; conversationId?: string }
  | { type: 'settings_changed' };

export type SyncEvent = SyncEventInput & { sourceTabId: string };

const TAB_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

let channel: BroadcastChannel | null = null;
if (typeof BroadcastChannel !== 'undefined') {
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
  } catch {
    channel = null;
  }
}

export function publishSyncEvent(event: SyncEventInput): void {
  const payload: SyncEvent = { ...event, sourceTabId: TAB_ID };
  try {
    channel?.postMessage(payload);
  } catch {
    // Ignore channel errors
  }
  try {
    window.localStorage.setItem(
      STORAGE_PING_KEY,
      JSON.stringify({ ...payload, ts: Date.now() }),
    );
  } catch {
    // Ignore storage ping errors (e.g. quota exceeded)
  }
}

export function subscribeSyncEvents(handler: (event: SyncEvent) => void): () => void {
  const onChannelMessage = (ev: MessageEvent<SyncEvent>) => {
    const data = ev.data;
    if (!data || data.sourceTabId === TAB_ID) return;
    handler(data);
  };

  const onStorage = (ev: StorageEvent) => {
    if (ev.key !== STORAGE_PING_KEY || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue) as SyncEvent;
      if (!parsed || parsed.sourceTabId === TAB_ID) return;
      handler(parsed);
    } catch {
      // Ignore malformed storage ping
    }
  };

  channel?.addEventListener('message', onChannelMessage);
  window.addEventListener('storage', onStorage);

  return () => {
    channel?.removeEventListener('message', onChannelMessage);
    window.removeEventListener('storage', onStorage);
  };
}

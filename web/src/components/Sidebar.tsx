import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  FolderKanban,
  FolderPlus,
  MessageSquarePlus,
  Monitor,
  Moon,
  Pencil,
  Pin,
  PinOff,
  Search,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { SettingsTab } from './SettingsModal';
import { getStorageBackendName } from '../lib/storage';
import { useChatStore } from '../store/chatStore';
import type { Conversation, ThemeMode } from '../types/chat';

interface SidebarProps {
  isOpen: boolean;
  onCloseMobile: () => void;
  onOpenSettings: (tab?: SettingsTab) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}

type DateGroup = 'Pinned' | 'Today' | 'Yesterday' | 'Previous 7 days' | 'Older';

function classifyConversationGroup(conv: Conversation, nowMs: number): DateGroup {
  if (conv.pinned) return 'Pinned';
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const startOfSevenDays = startOfToday - 7 * 24 * 60 * 60 * 1000;

  if (conv.updatedAt >= startOfToday) return 'Today';
  if (conv.updatedAt >= startOfYesterday) return 'Yesterday';
  if (conv.updatedAt >= startOfSevenDays) return 'Previous 7 days';
  return 'Older';
}

const GROUP_ORDER: DateGroup[] = ['Pinned', 'Today', 'Yesterday', 'Previous 7 days', 'Older'];

export function Sidebar({
  isOpen,
  onCloseMobile,
  onOpenSettings,
  searchInputRef,
}: SidebarProps) {
  const {
    conversations,
    activeConversation,
    streamingConversationIds,
    settings,
    createNewChat,
    selectConversation,
    renameConversation,
    togglePinConversation,
    deleteConversation,
    updateSettings,
    setActiveProject,
  } = useChatStore();

  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations.filter((conv) => {
      if (settings.activeProjectId && conv.projectId !== settings.activeProjectId) {
        return false;
      }
      if (!q) return true;
      if (conv.title.toLowerCase().includes(q)) return true;
      return Object.values(conv.messages).some((m) => m.text.toLowerCase().includes(q));
    });
  }, [conversations, query, settings.activeProjectId]);

  const grouped = useMemo(() => {
    const map = new Map<DateGroup, Conversation[]>();
    for (const group of GROUP_ORDER) {
      map.set(group, []);
    }
    for (const conv of filtered) {
      const g = classifyConversationGroup(conv, nowMs);
      map.get(g)!.push(conv);
    }
    return GROUP_ORDER.map((g) => ({ label: g, items: map.get(g)! })).filter(
      (entry) => entry.items.length > 0,
    );
  }, [filtered, nowMs]);

  const cycleTheme = () => {
    const order: ThemeMode[] = ['system', 'light', 'dark'];
    const idx = order.indexOf(settings.theme);
    const next = order[(idx + 1) % order.length]!;
    void updateSettings({ ...settings, theme: next });
  };

  const themeIcon =
    settings.theme === 'dark' ? (
      <Moon className="h-4 w-4" />
    ) : settings.theme === 'light' ? (
      <Sun className="h-4 w-4" />
    ) : (
      <Monitor className="h-4 w-4" />
    );

  const commitRename = (id: string) => {
    if (editingTitle.trim()) {
      renameConversation(id, editingTitle);
    }
    setEditingId(null);
  };

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/35 backdrop-blur-[1px] lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Conversation history"
        className={`fixed inset-y-0 left-0 z-40 flex w-72 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] transition-all duration-200 lg:static ${
          isOpen ? 'translate-x-0' : '-translate-x-full lg:hidden'
        }`}
      >
        {/* Top New Chat + Mobile Close */}
        <div className="flex items-center gap-2 p-3">
          <button
            type="button"
            data-testid="new-chat-button"
            onClick={() => {
              createNewChat();
              onCloseMobile();
            }}
            className="flex flex-1 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm font-medium text-[var(--text-primary)] shadow-xs transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <MessageSquarePlus className="h-4 w-4 text-[var(--accent)]" />
            <span>New chat</span>
            <kbd className="ml-auto hidden rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--text-muted)] sm:inline">
              Ctrl+Shift+O
            </kbd>
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/10 lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Project Workspace selector */}
        <div className="flex items-center gap-1.5 px-3 pb-2">
          <div className="relative flex-1">
            <FolderKanban className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--accent)]" />
            <select
              aria-label="Filter by project workspace"
              value={settings.activeProjectId ?? ''}
              onChange={(e) => void setActiveProject(e.target.value || null)}
              className="w-full appearance-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-6 text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="">All Workspaces ({conversations.length})</option>
              {settings.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.knowledgeDocs.length} docs)
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => onOpenSettings('projects')}
            title="Manage project workspaces"
            aria-label="Manage project workspaces"
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Search */}
        <div className="px-3 pb-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chats (Ctrl+K)"
              aria-label="Search conversations"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
            />
          </div>
        </div>

        {/* Grouped conversation list */}
        <nav className="flex-1 overflow-y-auto px-2 py-1" aria-label="Chats">
          {grouped.length === 0 ? (
            <div className="px-3 py-8 text-center text-xs text-[var(--text-muted)]">
              {query.trim() ? 'No matching chats found.' : 'No conversations yet.'}
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.label} className="mb-3">
                <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {group.label}
                </div>
                <ul className="space-y-0.5">
                  {group.items.map((conv) => {
                    const isActive = activeConversation?.id === conv.id;
                    const isStreaming = streamingConversationIds.has(conv.id);
                    const isEditing = editingId === conv.id;

                    return (
                      <li key={conv.id} className="group relative">
                        {isEditing ? (
                          <div className="flex items-center gap-1 rounded-lg bg-[var(--bg-surface)] px-2 py-1 border border-[var(--accent)]">
                            <input
                              type="text"
                              autoFocus
                              value={editingTitle}
                              onChange={(e) => setEditingTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRename(conv.id);
                                if (e.key === 'Escape') setEditingId(null);
                              }}
                              onBlur={() => commitRename(conv.id)}
                              aria-label="Rename chat"
                              className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] focus:outline-none"
                            />
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                commitRename(conv.id);
                              }}
                              className="rounded p-1 text-emerald-600 hover:bg-black/5"
                              aria-label="Confirm rename"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div
                            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm transition ${
                              isActive
                                ? 'bg-[var(--bg-user-bubble)] font-medium text-[var(--text-primary)]'
                                : 'text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/5'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                selectConversation(conv.id);
                                onCloseMobile();
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
                            >
                              {isStreaming && (
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)] animate-pulse"
                                  title="Streaming"
                                />
                              )}
                              <span dir="auto" className="truncate text-[13px]">
                                {conv.title}
                              </span>
                            </button>

                            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(conv.id);
                                  setEditingTitle(conv.title);
                                }}
                                title="Rename"
                                aria-label={`Rename ${conv.title}`}
                                className="rounded p-1 text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => togglePinConversation(conv.id)}
                                title={conv.pinned ? 'Unpin' : 'Pin'}
                                aria-label={conv.pinned ? `Unpin ${conv.title}` : `Pin ${conv.title}`}
                                className="rounded p-1 text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                              >
                                {conv.pinned ? (
                                  <PinOff className="h-3 w-3 text-[var(--accent)]" />
                                ) : (
                                  <Pin className="h-3 w-3" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteConversation(conv.id)}
                                title="Delete chat"
                                aria-label={`Delete ${conv.title}`}
                                className="rounded p-1 text-[var(--text-muted)] hover:bg-red-500/15 hover:text-red-600 dark:hover:text-red-400"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </nav>

        {/* Footer: Theme + Settings + Developer Credit */}
        <div className="border-t border-[var(--border-subtle)] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onOpenSettings('general')}
              className="flex flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <Settings className="h-4 w-4" />
              <span>Settings & Data</span>
            </button>

            <button
              type="button"
              onClick={cycleTheme}
              title={`Theme: ${settings.theme} (click to cycle)`}
              aria-label={`Cycle theme (current: ${settings.theme})`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              {themeIcon}
              <span className="capitalize">{settings.theme}</span>
            </button>
          </div>

          <div className="mt-2 rounded-xl border border-[var(--accent)]/40 bg-gradient-to-r from-[var(--accent-soft)] via-[var(--accent)]/15 to-[var(--accent-soft)] px-3 py-2 text-center shadow-xs">
            <div className="text-[9px] font-bold uppercase tracking-[0.18em] text-[var(--accent)]">
              Developer
            </div>
            <div className="mt-0.5 text-xs font-extrabold tracking-wide text-[var(--text-primary)]">
              MOHAMED FAZIL PASHA
            </div>
          </div>

          <div className="mt-1.5 px-2.5 text-[10px] text-[var(--text-muted)]">
            Localhost only · Storage: {getStorageBackendName()}
          </div>
        </div>
      </aside>
    </>
  );
}

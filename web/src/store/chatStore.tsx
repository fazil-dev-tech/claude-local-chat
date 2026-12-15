import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getActiveBranch } from '../lib/branch';
import { DEFAULT_SETTINGS, ROOT_PARENT_KEY } from '../lib/constants';
import {
  buildConversationMarkdown,
  buildExportBundle,
  parseImportJson,
  triggerJsonDownload,
  triggerMarkdownDownload,
} from '../lib/exportImport';
import {
  fetchAgentsOverview,
  fetchKeyHealth,
  fetchModels,
  generateChatTitle,
  resetKeyHealthApi,
  setKillSwitchApi,
  streamChat,
  type ApiChatMessage,
} from '../lib/sseClient';
import {
  clearAllConversationsFromStorage,
  deleteConversationFromStorage,
  loadAllConversations,
  loadSettings,
  normalizeSettings,
  onStorageQuotaExceeded,
  saveConversation,
  saveManyConversations,
  saveSettings,
} from '../lib/storage';
import { publishSyncEvent, subscribeSyncEvents } from '../lib/sync';
import type {
  ActiveBranchNode,
  AgentRunTrace,
  AppSettings,
  ArtifactPreview,
  Conversation,
  KeyHealthSnapshot,
  KillSwitchStatus,
  MemoryEntry,
  MessageAttachment,
  OrchestrationMode,
  PersonaPreset,
  ProjectWorkspace,
  PromptTemplate,
  PublicAgentInfo,
  PublicModelInfo,
  StoredMessage,
  ThinkingDepth,
  ToastMessage,
} from '../types/chat';

function composeEffectiveSystemPrompt(
  rawSettings: AppSettings,
  conv: Conversation | null,
): string {
  const settings = normalizeSettings(rawSettings);
  const sections: string[] = [];
  if (settings.systemPrompt.trim()) {
    sections.push(settings.systemPrompt.trim());
  }

  const personaId = conv?.personaId ?? settings.activePersonaId;
  const persona = settings.personas.find((p) => p.id === personaId);
  if (persona && persona.systemPrompt.trim()) {
    sections.push(`<active_persona name="${persona.name}">\n${persona.systemPrompt.trim()}\n</active_persona>`);
  }

  const projectId = conv?.projectId ?? settings.activeProjectId ?? undefined;
  const project = projectId ? settings.projects.find((p) => p.id === projectId) : undefined;
  if (project) {
    const projectLines: string[] = [`<project_workspace name="${project.name}">`];
    if (project.systemInstructions.trim()) {
      projectLines.push(`<instructions>\n${project.systemInstructions.trim()}\n</instructions>`);
    }
    let remainingBudget = 16_000;
    for (const doc of project.knowledgeDocs.slice(0, 6)) {
      if (remainingBudget <= 200) break;
      const slice = doc.content.slice(0, remainingBudget);
      remainingBudget -= slice.length;
      projectLines.push(`<knowledge_doc name="${doc.name}">\n${slice}\n</knowledge_doc>`);
    }
    projectLines.push('</project_workspace>');
    sections.push(projectLines.join('\n'));
  }

  if (settings.memoryEnabled) {
    const activeMemories = settings.memories.filter((m) => m.enabled && m.content.trim());
    if (activeMemories.length > 0) {
      let memBudget = 4_000;
      const memLines: string[] = [];
      for (const mem of activeMemories.slice(0, 25)) {
        const line = `- [${mem.category}] ${mem.content.trim()}`;
        if (memBudget - line.length < 0) break;
        memBudget -= line.length;
        memLines.push(line);
      }
      if (memLines.length > 0) {
        sections.push(`<persistent_memory>\n${memLines.join('\n')}\n</persistent_memory>`);
      }
    }
  }

  return sections.join('\n\n');
}

function pickCompareModels(
  enabledModels: PublicModelInfo[],
  allModels: PublicModelInfo[],
  settings: AppSettings,
): PublicModelInfo[] {
  const custom = settings.compareModelIds;
  if (Array.isArray(custom) && custom.length === 2 && custom[0] !== custom[1]) {
    const first = enabledModels.find((m) => m.id === custom[0]);
    const second = enabledModels.find((m) => m.id === custom[1]);
    if (first && second) return [first, second];
  }
  if (enabledModels.length >= 2) return enabledModels.slice(0, 2);
  return (enabledModels.length > 0 ? enabledModels : allModels).slice(0, 2);
}

function buildApiMessage(msg: StoredMessage): ApiChatMessage | null {
  const parts: ApiChatMessage['content'] = [];

  if (msg.attachments && msg.attachments.length > 0) {
    for (const att of msg.attachments) {
      if (att.kind === 'text' && att.extractedText) {
        const header = `[Attached file: ${att.name}]\n`;
        const maxBody = 99_500 - header.length;
        const body =
          att.extractedText.length > maxBody
            ? att.extractedText.slice(0, maxBody)
            : att.extractedText;
        parts.push({ type: 'text', text: `${header}${body}` });
      } else if (att.kind === 'image' && att.dataBase64) {
        parts.push({
          type: 'image',
          mimeType: att.mimeType,
          dataBase64: att.dataBase64,
        });
      }
    }
  }

  if (msg.text.trim().length > 0) {
    parts.push({ type: 'text', text: msg.text });
  }

  if (parts.length === 0) return null;
  return { role: msg.role, content: parts };
}

function createEmptyConversation(
  selectedModelId: string,
  orchestrationMode: OrchestrationMode = 'single',
): Conversation {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    title: 'New Chat',
    pinned: false,
    selectedModelId,
    orchestrationMode,
    compareMode: false,
    draft: '',
    selectedChildByParent: {},
    messages: {},
    createdAt: now,
    updatedAt: now,
  };
}

function sortConversations(list: Conversation[]): Conversation[] {
  return [...list].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
}

interface ChatContextValue {
  isHydrating: boolean;
  models: PublicModelInfo[];
  modelsLoading: boolean;
  mockMode: boolean;
  agentsInfo: PublicAgentInfo[];
  keyHealth: KeyHealthSnapshot[];
  killSwitch: KillSwitchStatus;
  inspectedTrace: AgentRunTrace | null;
  setInspectedTrace: (trace: AgentRunTrace | null) => void;
  inspectorOpen: boolean;
  setInspectorOpen: (open: boolean) => void;
  conversations: Conversation[];
  activeConversation: Conversation | null;
  activeBranch: ActiveBranchNode[];
  settings: Required<AppSettings>;
  activeProject: ProjectWorkspace | null;
  activePersona: PersonaPreset | null;
  unassignedDraft: string;
  setUnassignedDraft: (text: string) => void;
  composerFocusTick: number;
  requestComposerInsert: (text: string, mode?: OrchestrationMode) => void;
  toasts: ToastMessage[];
  activeArtifact: ArtifactPreview | null;
  streamingConversationIds: Set<string>;
  isActiveStreaming: boolean;
  srAnnouncement: string;
  draftAttachments: MessageAttachment[];
  setDraftAttachments: React.Dispatch<React.SetStateAction<MessageAttachment[]>>;
  setActiveArtifact: (artifact: ArtifactPreview | null) => void;
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  createNewChat: () => void;
  selectConversation: (id: string) => void;
  renameConversation: (id: string, title: string) => void;
  togglePinConversation: (id: string) => void;
  deleteConversation: (id: string) => void;
  setConversationModel: (id: string, modelId: string) => void;
  setConversationMode: (id: string, mode: OrchestrationMode) => void;
  setConversationDepth: (id: string, depth: ThinkingDepth) => void;
  setConversationProject: (id: string, projectId?: string) => void;
  setConversationPersona: (id: string, personaId?: string) => void;
  toggleCompareMode: (id: string) => void;
  updateDraft: (id: string, draft: string) => void;
  switchBranch: (conversationId: string, parentKey: string, targetMessageId: string) => void;
  setMessageFeedback: (
    conversationId: string,
    messageId: string,
    feedback: 'up' | 'down' | null,
  ) => void;
  preferredModelId: string;
  setPreferredModelId: (modelId: string) => void;
  preferredMode: OrchestrationMode;
  setPreferredMode: (mode: OrchestrationMode) => void;
  preferredDepth: ThinkingDepth;
  setPreferredDepth: (depth: ThinkingDepth) => void;
  preferredCompareMode: boolean;
  togglePreferredCompareMode: () => void;
  sendMessage: (text: string, attachments?: MessageAttachment[]) => Promise<void>;
  stopStreaming: (conversationId?: string) => void;
  regenerateAssistant: (conversationId: string, assistantMessageId: string) => Promise<void>;
  continueAssistant: (conversationId: string, assistantMessageId: string) => Promise<void>;
  editUserMessage: (
    conversationId: string,
    userMessageId: string,
    newText: string,
  ) => Promise<void>;
  selectCompareWinner: (conversationId: string, parentId: string, chosenId: string) => void;
  updateSettings: (next: AppSettings) => Promise<void>;
  setActiveProject: (projectId: string | null) => Promise<void>;
  upsertProject: (project: ProjectWorkspace) => Promise<void>;
  deleteProject: (projectId: string) => Promise<void>;
  setActivePersona: (personaId: string) => Promise<void>;
  upsertPersona: (persona: PersonaPreset) => Promise<void>;
  deletePersona: (personaId: string) => Promise<void>;
  addMemory: (content: string, category?: MemoryEntry['category']) => Promise<void>;
  toggleMemory: (id: string) => Promise<void>;
  deleteMemory: (id: string) => Promise<void>;
  upsertPromptTemplate: (tpl: PromptTemplate) => Promise<void>;
  deletePromptTemplate: (id: string) => Promise<void>;
  exportAllChats: () => void;
  exportConversationMarkdown: (conversationId?: string) => void;
  compactActiveConversation: () => void;
  importChatsFromJson: (rawJson: string) => Promise<number>;
  clearAllChats: () => Promise<void>;
  refreshModels: () => Promise<void>;
  refreshAgentHealth: () => Promise<void>;
  resetKeyHealth: (keyId?: string) => Promise<void>;
  toggleKillSwitch: (active: boolean) => Promise<void>;
}

const ChatContext = createContext<ChatContextValue | null>(null);

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const [isHydrating, setIsHydrating] = useState(true);
  const [models, setModels] = useState<PublicModelInfo[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [mockMode, setMockMode] = useState(false);
  const [agentsInfo, setAgentsInfo] = useState<PublicAgentInfo[]>([]);
  const [keyHealth, setKeyHealth] = useState<KeyHealthSnapshot[]>([]);
  const [killSwitch, setKillSwitch] = useState<KillSwitchStatus>({
    active: false,
    reason: '',
    activeRunCount: 0,
  });
  const [inspectedTrace, setInspectedTrace] = useState<AgentRunTrace | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [preferredModelId, setPreferredModelId] = useState<string>('model-a');
  const [preferredMode, setPreferredMode] = useState<OrchestrationMode>('single');
  const [preferredDepth, setPreferredDepth] = useState<ThinkingDepth>('balanced');
  const [preferredCompareMode, setPreferredCompareMode] = useState<boolean>(false);
  const [settings, setSettings] = useState<Required<AppSettings>>(DEFAULT_SETTINGS);
  const [unassignedDraft, setUnassignedDraft] = useState<string>('');
  const [composerFocusTick, setComposerFocusTick] = useState<number>(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [activeArtifact, setActiveArtifact] = useState<ArtifactPreview | null>(null);
  const [streamingIds, setStreamingIds] = useState<Set<string>>(new Set());
  const [srAnnouncement, setSrAnnouncement] = useState('');
  const [draftAttachments, setDraftAttachments] = useState<MessageAttachment[]>([]);

  const conversationsRef = useRef<Conversation[]>([]);
  const settingsRef = useRef<Required<AppSettings>>(settings);
  const activeIdRef = useRef<string | null>(activeConversationId);
  const modelsRef = useRef<PublicModelInfo[]>([]);
  const preferredDepthRef = useRef<ThinkingDepth>(preferredDepth);

  useEffect(() => {
    preferredDepthRef.current = preferredDepth;
  }, [preferredDepth]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  useEffect(() => {
    activeIdRef.current = activeConversationId;
  }, [activeConversationId]);
  useEffect(() => {
    modelsRef.current = models;
  }, [models]);

  const controllersRef = useRef<Map<string, Map<string, AbortController>>>(new Map());
  const sendingGuardRef = useRef<boolean>(false);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastMessage, 'id'>) => {
      const id = crypto.randomUUID();
      setToasts((prev) => [...prev.slice(-4), { ...toast, id }]);
      if (!toast.persistent) {
        setTimeout(() => {
          dismissToast(id);
        }, 5500);
      }
    },
    [dismissToast],
  );

  const refreshModels = useCallback(async () => {
    setModelsLoading(true);
    try {
      const data = await fetchModels();
      setModels(data.models);
      setMockMode(data.mockMode);
      const firstEnabled = data.models.find((m) => m.enabled)?.id ?? data.models[0]?.id;
      if (firstEnabled) {
        setPreferredModelId((prev) =>
          data.models.some((m) => m.id === prev && m.enabled) ? prev : firstEnabled,
        );
      }
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Server unreachable',
        message:
          err instanceof Error
            ? err.message
            : 'Could not load model list from local backend.',
      });
    } finally {
      setModelsLoading(false);
    }
  }, [pushToast]);

  const refreshAgentHealth = useCallback(async () => {
    try {
      const data = await fetchKeyHealth();
      setKeyHealth(data.keys);
      setKillSwitch(data.killSwitch);
    } catch {
      // Ignore background health poll failures
    }
  }, []);

  const resetKeyHealth = useCallback(
    async (keyId?: string) => {
      try {
        const keys = await resetKeyHealthApi(keyId);
        setKeyHealth(keys);
        pushToast({ kind: 'success', message: 'API key health status reset.' });
      } catch (err) {
        pushToast({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Failed to reset key health.',
        });
      }
    },
    [pushToast],
  );

  const exportAllChats = useCallback(() => {
    const bundle = buildExportBundle(conversationsRef.current, settingsRef.current);
    triggerJsonDownload(bundle);
    pushToast({
      kind: 'success',
      message: `Exported ${conversationsRef.current.length} conversation(s) to JSON.`,
    });
  }, [pushToast]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [loadedConvs, loadedSettings] = await Promise.all([
        loadAllConversations(),
        loadSettings(),
      ]);
      if (!mounted) return;
      setSettings(loadedSettings);
      conversationsRef.current = loadedConvs;
      setConversations(loadedConvs);
      if (loadedConvs.length > 0) {
        setActiveConversationId(loadedConvs[0]!.id);
      }
      setIsHydrating(false);
    })();

    (async () => {
      try {
        const [modelsData, agentsData] = await Promise.all([
          fetchModels(),
          fetchAgentsOverview().catch(() => null),
        ]);
        if (!mounted) return;
        setModels(modelsData.models);
        setMockMode(modelsData.mockMode);
        const firstEnabled =
          modelsData.models.find((m) => m.enabled)?.id ?? modelsData.models[0]?.id;
        if (firstEnabled) {
          setPreferredModelId((prev) =>
            modelsData.models.some((m) => m.id === prev && m.enabled) ? prev : firstEnabled,
          );
        }
        if (agentsData) {
          setAgentsInfo(agentsData.agents);
          setKeyHealth(agentsData.keyHealth);
          setKillSwitch(agentsData.killSwitch);
        }
      } catch (err) {
        if (!mounted) return;
        pushToast({
          kind: 'error',
          title: 'Server unreachable',
          message:
            err instanceof Error
              ? err.message
              : 'Could not load model list from local backend.',
        });
      } finally {
        if (mounted) setModelsLoading(false);
      }
    })();

    const unsubQuota = onStorageQuotaExceeded(() => {
      pushToast({
        kind: 'warning',
        title: 'Browser storage quota reached',
        message:
          'Local storage is full. Export your conversations as JSON and delete older chats.',
        actionLabel: 'Export JSON',
        onAction: () => {
          const bundle = buildExportBundle(conversationsRef.current, settingsRef.current);
          triggerJsonDownload(bundle);
        },
        persistent: true,
      });
    });

    const unsubSync = subscribeSyncEvents(async (ev) => {
      if (ev.type === 'settings_changed') {
        const freshSettings = await loadSettings();
        setSettings(freshSettings);
        return;
      }
      if (ev.type === 'conversations_changed') {
        const freshList = await loadAllConversations();
        const activeStreams = new Set(controllersRef.current.keys());
        const merged =
          activeStreams.size === 0
            ? freshList
            : freshList.map((c) => {
                const existing = conversationsRef.current.find((p) => p.id === c.id);
                return activeStreams.has(c.id) && existing ? existing : c;
              });
        conversationsRef.current = merged;
        setConversations(merged);
      }
    });

    return () => {
      mounted = false;
      unsubQuota();
      unsubSync();
    };
  }, [pushToast]);

  useEffect(() => {
    const onBeforeUnload = () => {
      for (const convId of controllersRef.current.keys()) {
        const conv = conversationsRef.current.find((c) => c.id === convId);
        if (conv) {
          void saveConversation(conv).catch(() => undefined);
        }
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const defaultModelId = useMemo(() => {
    const preferred = models.find((m) => m.id === preferredModelId && m.enabled);
    if (preferred) return preferred.id;
    const enabled = models.find((m) => m.enabled);
    return enabled?.id ?? models[0]?.id ?? 'model-a';
  }, [models, preferredModelId]);

  const togglePreferredCompareMode = useCallback(() => {
    setPreferredCompareMode((prev) => !prev);
  }, []);

  const activeConversation = useMemo(() => {
    if (!activeConversationId) return null;
    return conversations.find((c) => c.id === activeConversationId) ?? null;
  }, [conversations, activeConversationId]);

  const activeBranch = useMemo(() => getActiveBranch(activeConversation), [activeConversation]);

  const commitConversation = useCallback(
    (updater: (prev: Conversation[]) => Conversation[], persistTarget?: Conversation | null) => {
      const next = sortConversations(updater(conversationsRef.current));
      conversationsRef.current = next;
      setConversations(next);
      if (persistTarget) {
        void saveConversation(persistTarget)
          .then(() =>
            publishSyncEvent({ type: 'conversations_changed', conversationId: persistTarget.id }),
          )
          .catch(() => undefined);
      }
    },
    [],
  );

  const mutateConversation = useCallback(
    (
      convId: string,
      transform: (conv: Conversation) => Conversation,
      options: { persist?: boolean; broadcast?: boolean } = { persist: true, broadcast: true },
    ) => {
      const idx = conversationsRef.current.findIndex((c) => c.id === convId);
      if (idx === -1) return null;
      const updatedConv = transform(conversationsRef.current[idx]!);
      const copy = [...conversationsRef.current];
      copy[idx] = updatedConv;
      const next = sortConversations(copy);
      conversationsRef.current = next;
      setConversations(next);

      if (options.persist) {
        void saveConversation(updatedConv)
          .then(() => {
            if (options.broadcast) {
              publishSyncEvent({ type: 'conversations_changed', conversationId: updatedConv.id });
            }
          })
          .catch(() => undefined);
      }
      return updatedConv;
    },
    [],
  );

  const stopStreaming = useCallback((targetConvId?: string) => {
    const convId = targetConvId ?? activeIdRef.current;
    if (!convId) return;
    const convControllers = controllersRef.current.get(convId);
    if (!convControllers || convControllers.size === 0) return;

    for (const controller of convControllers.values()) {
      controller.abort();
    }
    setSrAnnouncement('Response stopped.');
  }, []);

  const toggleKillSwitch = useCallback(
    async (active: boolean) => {
      try {
        const status = await setKillSwitchApi(active);
        setKillSwitch(status);
        if (active) {
          for (const convId of controllersRef.current.keys()) {
            stopStreaming(convId);
          }
          pushToast({
            kind: 'warning',
            title: 'Kill Switch Activated',
            message: 'All active multi-agent runs were aborted.',
          });
        } else {
          pushToast({ kind: 'success', message: 'Kill switch deactivated.' });
        }
      } catch (err) {
        pushToast({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Failed to toggle kill switch.',
        });
      }
    },
    [pushToast, stopStreaming],
  );

  const createNewChat = useCallback(() => {
    setActiveConversationId(null);
    setActiveArtifact(null);
    setDraftAttachments([]);
  }, []);

  const selectConversation = useCallback((id: string) => {
    setActiveConversationId(id);
    setActiveArtifact(null);
    setDraftAttachments([]);
  }, []);

  const renameConversation = useCallback(
    (id: string, title: string) => {
      const cleaned = title.trim().slice(0, 120);
      if (!cleaned) return;
      mutateConversation(id, (c) => ({ ...c, title: cleaned, updatedAt: Date.now() }));
    },
    [mutateConversation],
  );

  const togglePinConversation = useCallback(
    (id: string) => {
      mutateConversation(id, (c) => ({ ...c, pinned: !c.pinned, updatedAt: Date.now() }));
    },
    [mutateConversation],
  );

  const deleteConversation = useCallback(
    (id: string) => {
      stopStreaming(id);
      const remaining = conversationsRef.current.filter((c) => c.id !== id);
      conversationsRef.current = remaining;
      setConversations(remaining);
      if (activeIdRef.current === id) {
        setActiveConversationId(remaining[0]?.id ?? null);
        setActiveArtifact(null);
        setDraftAttachments([]);
      }
      void deleteConversationFromStorage(id)
        .then(() => publishSyncEvent({ type: 'conversations_changed', conversationId: id }))
        .catch(() => undefined);
    },
    [stopStreaming],
  );

  const setConversationModel = useCallback(
    (id: string, modelId: string) => {
      mutateConversation(id, (c) => ({ ...c, selectedModelId: modelId }));
    },
    [mutateConversation],
  );

  const setConversationMode = useCallback(
    (id: string, mode: OrchestrationMode) => {
      mutateConversation(id, (c) => ({ ...c, orchestrationMode: mode }));
    },
    [mutateConversation],
  );

  const setConversationDepth = useCallback(
    (id: string, depth: ThinkingDepth) => {
      mutateConversation(id, (c) => ({ ...c, thinkingDepth: depth }));
    },
    [mutateConversation],
  );

  const setConversationProject = useCallback(
    (id: string, projectId?: string) => {
      mutateConversation(id, (c) => ({ ...c, projectId: projectId || undefined }));
    },
    [mutateConversation],
  );

  const setConversationPersona = useCallback(
    (id: string, personaId?: string) => {
      mutateConversation(id, (c) => ({ ...c, personaId: personaId || undefined }));
    },
    [mutateConversation],
  );

  const requestComposerInsert = useCallback(
    (text: string, mode?: OrchestrationMode) => {
      const curId = activeIdRef.current;
      if (mode) {
        if (curId) {
          mutateConversation(curId, (c) => ({ ...c, orchestrationMode: mode }));
        } else {
          setPreferredMode(mode);
        }
      }
      if (curId) {
        mutateConversation(curId, (c) => ({ ...c, draft: text }), { persist: true, broadcast: false });
      } else {
        setUnassignedDraft(text);
      }
      setComposerFocusTick((n) => n + 1);
    },
    [mutateConversation],
  );

  const toggleCompareMode = useCallback(
    (id: string) => {
      mutateConversation(id, (c) => ({ ...c, compareMode: !c.compareMode }));
    },
    [mutateConversation],
  );

  const updateDraft = useCallback(
    (id: string, draft: string) => {
      mutateConversation(
        id,
        (c) => ({ ...c, draft }),
        { persist: true, broadcast: false },
      );
    },
    [mutateConversation],
  );

  const switchBranch = useCallback(
    (conversationId: string, parentKey: string, targetMessageId: string) => {
      mutateConversation(conversationId, (c) => ({
        ...c,
        selectedChildByParent: {
          ...c.selectedChildByParent,
          [parentKey]: targetMessageId,
        },
      }));
    },
    [mutateConversation],
  );

  const selectCompareWinner = useCallback(
    (conversationId: string, parentId: string, chosenId: string) => {
      mutateConversation(conversationId, (c) => ({
        ...c,
        selectedChildByParent: {
          ...c.selectedChildByParent,
          [parentId]: chosenId,
        },
      }));
    },
    [mutateConversation],
  );

  const setMessageFeedback = useCallback(
    (conversationId: string, messageId: string, feedback: 'up' | 'down' | null) => {
      mutateConversation(conversationId, (c) => {
        const msg = c.messages[messageId];
        if (!msg) return c;
        return {
          ...c,
          messages: {
            ...c.messages,
            [messageId]: { ...msg, feedback, updatedAt: Date.now() },
          },
        };
      });
    },
    [mutateConversation],
  );

  const registerController = (convId: string, assistantId: string, ctrl: AbortController) => {
    let map = controllersRef.current.get(convId);
    if (!map) {
      map = new Map();
      controllersRef.current.set(convId, map);
    }
    map.set(assistantId, ctrl);
    setStreamingIds(new Set(controllersRef.current.keys()));
  };

  const unregisterController = (convId: string, assistantId: string) => {
    const map = controllersRef.current.get(convId);
    if (map) {
      map.delete(assistantId);
      if (map.size === 0) {
        controllersRef.current.delete(convId);
      }
    }
    setStreamingIds(new Set(controllersRef.current.keys()));
  };

  const runAssistantStream = useCallback(
    async (params: {
      conversationId: string;
      assistantMessageId: string;
      model: PublicModelInfo;
      mode: OrchestrationMode;
      apiMessages: ApiChatMessage[];
      appendExistingText?: boolean;
      triggerAutoTitleForUserText?: string;
    }) => {
      const { conversationId, assistantMessageId, model, mode, apiMessages, appendExistingText } =
        params;
      const controller = new AbortController();
      registerController(conversationId, assistantMessageId, controller);
      setSrAnnouncement(`${model.displayName} is responding.`);

      const startingConv = conversationsRef.current.find((c) => c.id === conversationId);
      const initialText = startingConv?.messages[assistantMessageId]?.text ?? '';
      let streamedTextTotal = '';
      let lastPersistAt = Date.now();
      let pendingBuffer = '';
      let pendingReasoning = '';
      let rafScheduled = false;

      const flushBuffer = (forcePersist = false) => {
        if (pendingBuffer.length > 0 || pendingReasoning.length > 0) {
          const deltaChunk = pendingBuffer;
          const reasoningChunk = pendingReasoning;
          pendingBuffer = '';
          pendingReasoning = '';

          const idx = conversationsRef.current.findIndex((c) => c.id === conversationId);
          if (idx === -1) return;
          const conv = conversationsRef.current[idx]!;
          const msg = conv.messages[assistantMessageId];
          if (!msg) return;
          const latestConv: Conversation = {
            ...conv,
            updatedAt: Date.now(),
            messages: {
              ...conv.messages,
              [assistantMessageId]: {
                ...msg,
                text: msg.text + deltaChunk,
                ...(reasoningChunk
                  ? { reasoningText: (msg.reasoningText ?? '') + reasoningChunk }
                  : {}),
                updatedAt: Date.now(),
              },
            },
          };
          const copy = [...conversationsRef.current];
          copy[idx] = latestConv;
          conversationsRef.current = copy;
          setConversations(copy);

          if (forcePersist || Date.now() - lastPersistAt > 350) {
            lastPersistAt = Date.now();
            void saveConversation(latestConv).catch(() => undefined);
          }
        }
      };

      const scheduleFlush = () => {
        if (rafScheduled) return;
        rafScheduled = true;
        requestAnimationFrame(() => {
          rafScheduled = false;
          flushBuffer(false);
        });
      };

      const updateTrace = (updater: (trace: AgentRunTrace) => AgentRunTrace) => {
        mutateConversation(
          conversationId,
          (c) => {
            const msg = c.messages[assistantMessageId];
            if (!msg) return c;
            const currentTrace: AgentRunTrace = msg.agentTrace ?? {
              runId: 'pending',
              mode,
              planNodes: [],
              steps: [],
            };
            return {
              ...c,
              messages: {
                ...c.messages,
                [assistantMessageId]: {
                  ...msg,
                  agentTrace: updater(currentTrace),
                  updatedAt: Date.now(),
                },
              },
            };
          },
          { persist: false, broadcast: false },
        );
      };

      const finalizeAssistant = (patch: Partial<StoredMessage>) => {
        flushBuffer(true);
        const completedText = `${initialText}${streamedTextTotal}`;
        const idx = conversationsRef.current.findIndex((c) => c.id === conversationId);
        if (idx === -1) return;
        const conv = conversationsRef.current[idx]!;
        const msg = conv.messages[assistantMessageId];
        if (!msg) return;

        const finalConv: Conversation = {
          ...conv,
          updatedAt: Date.now(),
          messages: {
            ...conv.messages,
            [assistantMessageId]: {
              ...msg,
              ...patch,
              updatedAt: Date.now(),
            },
          },
        };
        const copy = [...conversationsRef.current];
        copy[idx] = finalConv;
        const sorted = sortConversations(copy);
        conversationsRef.current = sorted;
        setConversations(sorted);

        void saveConversation(finalConv)
          .then(() => publishSyncEvent({ type: 'conversations_changed', conversationId }))
          .catch(() => undefined);

        void refreshAgentHealth();

        if (
          params.triggerAutoTitleForUserText &&
          finalConv.title === 'New Chat' &&
          patch.status === 'complete'
        ) {
          void generateChatTitle({
            userText: params.triggerAutoTitleForUserText,
            assistantText: completedText,
            preferredModelId: model.id,
          })
            .then((title) => {
              if (title && title !== 'New Chat') {
                mutateConversation(conversationId, (c) =>
                  c.title === 'New Chat' ? { ...c, title } : c,
                );
              }
            })
            .catch(() => undefined);
        }
      };

      let sawError = false;

      await streamChat(
        {
          modelId: model.id,
          mode,
          depth: startingConv?.thinkingDepth ?? preferredDepthRef.current,
          budget: settingsRef.current.budgetOverrides,
          messages: apiMessages,
          system: composeEffectiveSystemPrompt(settingsRef.current, startingConv ?? null),
          temperature: settingsRef.current.temperature,
          maxTokens: settingsRef.current.maxTokens,
        },
        {
          onReasoning(text) {
            pendingReasoning += text;
            scheduleFlush();
          },
          onDelta(text) {
            streamedTextTotal += text;
            pendingBuffer += text;
            scheduleFlush();
          },
          onPlan(ev) {
            updateTrace((t) => ({
              ...t,
              runId: ev.runId,
              mode: ev.mode,
              planNodes: ev.nodes,
            }));
          },
          onAgentStart(ev) {
            updateTrace((t) => {
              const idx = t.steps.findIndex((s) => s.nodeId === ev.nodeId);
              const nextStep = {
                nodeId: ev.nodeId,
                agentId: ev.agentId,
                role: ev.role,
                modelId: ev.modelId,
                keyId: ev.keyId,
                status: 'running' as const,
                partialText: '',
              };
              const steps = [...t.steps];
              if (idx >= 0) steps[idx] = nextStep;
              else steps.push(nextStep);
              return { ...t, runId: ev.runId, steps };
            });
          },
          onAgentDelta(ev) {
            updateTrace((t) => {
              const steps = t.steps.map((s) =>
                s.nodeId === ev.nodeId
                  ? { ...s, partialText: ((s.partialText ?? '') + ev.text).slice(-1200) }
                  : s,
              );
              return { ...t, steps };
            });
          },
          onAgentDone(ev) {
            updateTrace((t) => {
              const steps = t.steps.map((s) =>
                s.nodeId === ev.nodeId
                  ? {
                      ...s,
                      modelId: ev.modelId,
                      keyId: ev.keyId,
                      status: ev.outcome,
                      inputHash: ev.inputHash,
                      tokens: ev.tokens,
                      latencyMs: ev.latencyMs,
                      repaired: ev.repaired,
                      outputSummary: ev.outputSummary,
                      structuredOutput: ev.structuredOutput,
                    }
                  : s,
              );
              return { ...t, steps };
            });
          },
          onAgentError(ev) {
            updateTrace((t) => {
              const idx = t.steps.findIndex((s) => s.nodeId === ev.nodeId);
              const nextStep = {
                nodeId: ev.nodeId,
                agentId: ev.agentId,
                role: ev.agentId,
                modelId: ev.modelId,
                keyId: '',
                status: 'error' as const,
                latencyMs: ev.latencyMs,
                error: `${ev.code}: ${ev.message}`,
              };
              const steps = [...t.steps];
              if (idx >= 0) steps[idx] = { ...steps[idx]!, ...nextStep };
              else steps.push(nextStep);
              return { ...t, steps };
            });
          },
          onBudgetUpdate(ev) {
            updateTrace((t) => ({ ...t, runId: ev.runId, budget: ev.budget }));
          },
          onNotice(notice) {
            flushBuffer(false);
            mutateConversation(
              conversationId,
              (c) => {
                const msg = c.messages[assistantMessageId];
                if (!msg) return c;
                const existing = msg.notices ?? [];
                return {
                  ...c,
                  messages: {
                    ...c.messages,
                    [assistantMessageId]: {
                      ...msg,
                      notices: [...existing, notice.message],
                    },
                  },
                };
              },
              { persist: false, broadcast: false },
            );
          },
          onUsage(usage) {
            mutateConversation(
              conversationId,
              (c) => {
                const msg = c.messages[assistantMessageId];
                if (!msg) return c;
                return {
                  ...c,
                  messages: {
                    ...c.messages,
                    [assistantMessageId]: {
                      ...msg,
                      usage,
                    },
                  },
                };
              },
              { persist: false, broadcast: false },
            );
          },
          onError(err) {
            sawError = true;
            flushBuffer(true);
            const currentText = `${initialText}${streamedTextTotal}`;
            const hasText =
              Boolean(currentText.trim()) ||
              Boolean(err.partialText?.trim()) ||
              Boolean(appendExistingText);

            finalizeAssistant({
              ...(err.partialText && err.partialText.length > currentText.length
                ? { text: err.partialText }
                : {}),
              status: hasText ? 'interrupted' : 'error',
              finishReason: 'error',
              error: {
                code: err.code,
                message: err.message,
                retryable: err.retryable,
              },
            });
            setSrAnnouncement(`Error from ${model.displayName}: ${err.message}`);
          },
          onDone(finishReason) {
            if (sawError) return;
            flushBuffer(true);

            const finalText = `${initialText}${streamedTextTotal}`;

            if (finishReason === 'aborted') {
              finalizeAssistant({
                status: 'stopped',
                finishReason: 'aborted',
              });
              setSrAnnouncement('Response stopped.');
              return;
            }

            if (finishReason === 'error') {
              finalizeAssistant({
                status: finalText.trim() ? 'interrupted' : 'error',
                finishReason: 'error',
              });
              return;
            }

            if (!finalText.trim()) {
              finalizeAssistant({
                status: 'empty',
                finishReason,
              });
              setSrAnnouncement('No response returned.');
              return;
            }

            finalizeAssistant({
              status: 'complete',
              finishReason,
            });
            setSrAnnouncement(`${model.displayName} finished responding.`);
          },
        },
        controller.signal,
      );

      unregisterController(conversationId, assistantMessageId);
    },
    [mutateConversation, refreshAgentHealth],
  );

  const sendMessage = useCallback(
    async (rawText: string, attachments: MessageAttachment[] = []) => {
      if (sendingGuardRef.current) return;
      const trimmed = rawText.trim();
      if (!trimmed && attachments.length === 0) return;

      const currentActiveId = activeIdRef.current;
      if (currentActiveId && controllersRef.current.has(currentActiveId)) {
        return;
      }

      sendingGuardRef.current = true;
      try {
        let conv = currentActiveId
          ? conversationsRef.current.find((c) => c.id === currentActiveId) ?? null
          : null;

        const isBrandNew = !conv;
        if (!conv) {
          conv = {
            ...createEmptyConversation(defaultModelId, preferredMode),
            thinkingDepth: preferredDepthRef.current,
            compareMode: preferredCompareMode,
            ...(settingsRef.current.activeProjectId
              ? { projectId: settingsRef.current.activeProjectId }
              : {}),
            ...(settingsRef.current.activePersonaId
              ? { personaId: settingsRef.current.activePersonaId }
              : {}),
          };
        }
        const shouldAutoTitle =
          isBrandNew || (conv.title === 'New Chat' && Object.keys(conv.messages).length === 0);

        const modeToRun: OrchestrationMode = conv.orchestrationMode ?? preferredMode;
        const branch = getActiveBranch(conv);
        const parentId = branch.length > 0 ? branch[branch.length - 1]!.message.id : null;
        const parentKey = parentId ?? ROOT_PARENT_KEY;

        const enabledModels = modelsRef.current.filter((m) => m.enabled);
        const targetModels: PublicModelInfo[] =
          conv.compareMode && modeToRun === 'single'
            ? pickCompareModels(enabledModels, modelsRef.current, settingsRef.current)
            : [
                modelsRef.current.find((m) => m.id === conv!.selectedModelId) ??
                  enabledModels[0] ??
                  modelsRef.current[0]!,
              ].filter(Boolean);

        if (targetModels.length === 0) {
          pushToast({
            kind: 'error',
            title: 'No models available',
            message: 'Configure at least one API key in .env or start with MOCK=1.',
          });
          return;
        }

        const now = Date.now();
        const userMsg: StoredMessage = {
          id: crypto.randomUUID(),
          parentId,
          role: 'user',
          text: trimmed,
          ...(attachments.length > 0 ? { attachments } : {}),
          status: 'complete',
          createdAt: now,
          updatedAt: now,
        };

        const compareGroupId = targetModels.length > 1 ? crypto.randomUUID() : undefined;
        const assistantMsgs: StoredMessage[] = targetModels.map((m, i) => ({
          id: crypto.randomUUID(),
          parentId: userMsg.id,
          role: 'assistant',
          text: '',
          modelId: m.id,
          modelDisplayName:
            modeToRun === 'single' ? m.displayName : `Multi-Agent (${modeToRun})`,
          status: 'streaming',
          ...(compareGroupId ? { compareGroupId } : {}),
          createdAt: now + i + 1,
          updatedAt: now + i + 1,
        }));

        const nextMessages: Record<string, StoredMessage> = {
          ...conv.messages,
          [userMsg.id]: userMsg,
        };
        for (const a of assistantMsgs) {
          nextMessages[a.id] = a;
        }

        const nextConv: Conversation = {
          ...conv,
          draft: '',
          updatedAt: now,
          messages: nextMessages,
          selectedChildByParent: {
            ...conv.selectedChildByParent,
            [parentKey]: userMsg.id,
            [userMsg.id]: assistantMsgs[0]!.id,
          },
        };

        if (isBrandNew) {
          setActiveConversationId(nextConv.id);
          commitConversation((prev) => [nextConv, ...prev], nextConv);
        } else {
          commitConversation(
            (prev) => prev.map((c) => (c.id === nextConv.id ? nextConv : c)),
            nextConv,
          );
        }
        setDraftAttachments([]);

        const apiHistory = [
          ...branch.map((b) => buildApiMessage(b.message)).filter((x): x is ApiChatMessage => x !== null),
          buildApiMessage(userMsg),
        ].filter((x): x is ApiChatMessage => x !== null);

        await Promise.all(
          assistantMsgs.map((aMsg, idx) =>
            runAssistantStream({
              conversationId: nextConv.id,
              assistantMessageId: aMsg.id,
              model: targetModels[idx]!,
              mode: modeToRun,
              apiMessages: apiHistory,
              triggerAutoTitleForUserText:
                shouldAutoTitle && idx === 0 ? trimmed || attachments[0]?.name || 'Untitled chat' : undefined,
            }),
          ),
        );
      } finally {
        sendingGuardRef.current = false;
      }
    },
    [
      commitConversation,
      defaultModelId,
      preferredCompareMode,
      preferredMode,
      pushToast,
      runAssistantStream,
    ],
  );

  const regenerateAssistant = useCallback(
    async (conversationId: string, assistantMessageId: string) => {
      if (controllersRef.current.has(conversationId)) return;
      const conv = conversationsRef.current.find((c) => c.id === conversationId);
      if (!conv) return;
      const targetMsg = conv.messages[assistantMessageId];
      if (!targetMsg || targetMsg.role !== 'assistant' || !targetMsg.parentId) return;

      const branch = getActiveBranch(conv);
      const targetIdx = branch.findIndex((b) => b.message.id === assistantMessageId);
      if (targetIdx === -1) return;

      const historyUpToUser = branch
        .slice(0, targetIdx)
        .map((b) => buildApiMessage(b.message))
        .filter((x): x is ApiChatMessage => x !== null);

      const chosenModel =
        modelsRef.current.find((m) => m.id === conv.selectedModelId && m.enabled) ??
        modelsRef.current.find((m) => m.id === targetMsg.modelId) ??
        modelsRef.current.find((m) => m.enabled) ??
        modelsRef.current[0];

      if (!chosenModel) return;

      const modeToRun: OrchestrationMode = conv.orchestrationMode ?? 'single';
      const now = Date.now();
      const newAssistant: StoredMessage = {
        id: crypto.randomUUID(),
        parentId: targetMsg.parentId,
        role: 'assistant',
        text: '',
        modelId: chosenModel.id,
        modelDisplayName:
          modeToRun === 'single' ? chosenModel.displayName : `Multi-Agent (${modeToRun})`,
        status: 'streaming',
        createdAt: now,
        updatedAt: now,
      };

      const nextConv: Conversation = {
        ...conv,
        updatedAt: now,
        messages: {
          ...conv.messages,
          [newAssistant.id]: newAssistant,
        },
        selectedChildByParent: {
          ...conv.selectedChildByParent,
          [targetMsg.parentId]: newAssistant.id,
        },
      };

      commitConversation(
        (prev) => prev.map((c) => (c.id === conversationId ? nextConv : c)),
        nextConv,
      );

      const userParent = conv.messages[targetMsg.parentId];
      const shouldAutoTitle =
        conv.title === 'New Chat' &&
        userParent?.role === 'user' &&
        branch.filter((b) => b.message.role === 'user').length <= 1;

      await runAssistantStream({
        conversationId,
        assistantMessageId: newAssistant.id,
        model: chosenModel,
        mode: modeToRun,
        apiMessages: historyUpToUser,
        triggerAutoTitleForUserText: shouldAutoTitle
          ? userParent.text || userParent.attachments?.[0]?.name || 'Untitled chat'
          : undefined,
      });
    },
    [commitConversation, runAssistantStream],
  );

  const continueAssistant = useCallback(
    async (conversationId: string, assistantMessageId: string) => {
      if (controllersRef.current.has(conversationId)) return;
      const conv = conversationsRef.current.find((c) => c.id === conversationId);
      if (!conv) return;
      const targetMsg = conv.messages[assistantMessageId];
      if (!targetMsg || targetMsg.role !== 'assistant') return;

      const branch = getActiveBranch(conv);
      const targetIdx = branch.findIndex((b) => b.message.id === assistantMessageId);
      if (targetIdx === -1) return;

      const priorHistory = branch
        .slice(0, targetIdx)
        .map((b) => buildApiMessage(b.message))
        .filter((x): x is ApiChatMessage => x !== null);

      const chosenModel =
        modelsRef.current.find((m) => m.id === targetMsg.modelId && m.enabled) ??
        modelsRef.current.find((m) => m.id === conv.selectedModelId && m.enabled) ??
        modelsRef.current.find((m) => m.enabled) ??
        modelsRef.current[0];

      if (!chosenModel) return;

      const apiMessages: ApiChatMessage[] = [
        ...priorHistory,
        ...(targetMsg.text.trim()
          ? [{ role: 'assistant' as const, content: [{ type: 'text' as const, text: targetMsg.text }] }]
          : []),
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: targetMsg.text.trim()
                ? 'Continue directly from where you stopped without repeating anything you already wrote.'
                : 'Please answer my previous message.',
            },
          ],
        },
      ];

      mutateConversation(conversationId, (c) => ({
        ...c,
        updatedAt: Date.now(),
        messages: {
          ...c.messages,
          [assistantMessageId]: {
            ...targetMsg,
            status: 'streaming',
            error: undefined,
            finishReason: undefined,
            updatedAt: Date.now(),
          },
        },
      }));

      await runAssistantStream({
        conversationId,
        assistantMessageId,
        model: chosenModel,
        mode: 'single',
        apiMessages,
        appendExistingText: Boolean(targetMsg.text.trim()),
      });
    },
    [mutateConversation, runAssistantStream],
  );

  const editUserMessage = useCallback(
    async (conversationId: string, userMessageId: string, newText: string) => {
      if (controllersRef.current.has(conversationId)) return;
      const trimmed = newText.trim();
      const conv = conversationsRef.current.find((c) => c.id === conversationId);
      if (!conv) return;
      const origUser = conv.messages[userMessageId];
      if (!origUser || origUser.role !== 'user') return;
      if (!trimmed && (!origUser.attachments || origUser.attachments.length === 0)) return;

      const branch = getActiveBranch(conv);
      const userIdx = branch.findIndex((b) => b.message.id === userMessageId);
      if (userIdx === -1) return;

      const priorNodes = branch.slice(0, userIdx);
      const parentKey = origUser.parentId ?? ROOT_PARENT_KEY;

      const chosenModel =
        modelsRef.current.find((m) => m.id === conv.selectedModelId && m.enabled) ??
        modelsRef.current.find((m) => m.enabled) ??
        modelsRef.current[0];
      if (!chosenModel) return;

      const modeToRun: OrchestrationMode = conv.orchestrationMode ?? 'single';
      const now = Date.now();
      const editedUser: StoredMessage = {
        id: crypto.randomUUID(),
        parentId: origUser.parentId,
        role: 'user',
        text: trimmed,
        ...(origUser.attachments ? { attachments: origUser.attachments } : {}),
        status: 'complete',
        createdAt: now,
        updatedAt: now,
      };

      const newAssistant: StoredMessage = {
        id: crypto.randomUUID(),
        parentId: editedUser.id,
        role: 'assistant',
        text: '',
        modelId: chosenModel.id,
        modelDisplayName:
          modeToRun === 'single' ? chosenModel.displayName : `Multi-Agent (${modeToRun})`,
        status: 'streaming',
        createdAt: now + 1,
        updatedAt: now + 1,
      };

      const nextConv: Conversation = {
        ...conv,
        updatedAt: now,
        messages: {
          ...conv.messages,
          [editedUser.id]: editedUser,
          [newAssistant.id]: newAssistant,
        },
        selectedChildByParent: {
          ...conv.selectedChildByParent,
          [parentKey]: editedUser.id,
          [editedUser.id]: newAssistant.id,
        },
      };

      commitConversation(
        (prev) => prev.map((c) => (c.id === conversationId ? nextConv : c)),
        nextConv,
      );

      const apiHistory = [
        ...priorNodes.map((b) => buildApiMessage(b.message)).filter((x): x is ApiChatMessage => x !== null),
        buildApiMessage(editedUser),
      ].filter((x): x is ApiChatMessage => x !== null);

      await runAssistantStream({
        conversationId,
        assistantMessageId: newAssistant.id,
        model: chosenModel,
        mode: modeToRun,
        apiMessages: apiHistory,
      });
    },
    [commitConversation, runAssistantStream],
  );

  const updateSettings = useCallback(async (next: AppSettings) => {
    const normalized = normalizeSettings(next);
    settingsRef.current = normalized;
    setSettings(normalized);
    await saveSettings(normalized);
    publishSyncEvent({ type: 'settings_changed' });
  }, []);

  const setActiveProject = useCallback(
    async (projectId: string | null) => {
      const nextProject = projectId
        ? settingsRef.current.projects.find((p) => p.id === projectId) ?? null
        : null;
      await updateSettings({
        ...settingsRef.current,
        activeProjectId: nextProject ? nextProject.id : null,
      });
      if (nextProject?.defaultMode) setPreferredMode(nextProject.defaultMode);
      if (nextProject?.defaultModelId) setPreferredModelId(nextProject.defaultModelId);
    },
    [updateSettings],
  );

  const upsertProject = useCallback(
    async (project: ProjectWorkspace) => {
      const now = Date.now();
      const stamped: ProjectWorkspace = {
        ...project,
        createdAt: project.createdAt || now,
        updatedAt: now,
        knowledgeDocs: project.knowledgeDocs.map((d) => ({
          ...d,
          addedAt: d.addedAt || now,
        })),
      };
      const list = settingsRef.current.projects;
      const exists = list.some((p) => p.id === stamped.id);
      const nextProjects = exists
        ? list.map((p) => (p.id === stamped.id ? stamped : p))
        : [...list, stamped];
      await updateSettings({ ...settingsRef.current, projects: nextProjects });
    },
    [updateSettings],
  );

  const deleteProject = useCallback(
    async (projectId: string) => {
      const nextProjects = settingsRef.current.projects.filter((p) => p.id !== projectId);
      await updateSettings({
        ...settingsRef.current,
        projects: nextProjects,
        activeProjectId:
          settingsRef.current.activeProjectId === projectId
            ? null
            : settingsRef.current.activeProjectId,
      });
    },
    [updateSettings],
  );

  const setActivePersona = useCallback(
    async (personaId: string) => {
      const persona = settingsRef.current.personas.find((p) => p.id === personaId);
      if (!persona) return;
      await updateSettings({
        ...settingsRef.current,
        activePersonaId: persona.id,
        ...(typeof persona.temperature === 'number' ? { temperature: persona.temperature } : {}),
      });
      if (persona.preferredMode) {
        setPreferredMode(persona.preferredMode);
      }
      if (persona.preferredModelId) {
        setPreferredModelId(persona.preferredModelId);
      }
      const curId = activeIdRef.current;
      if (curId) {
        mutateConversation(curId, (c) => ({
          ...c,
          personaId: persona.id,
          ...(persona.preferredMode ? { orchestrationMode: persona.preferredMode } : {}),
        }));
      }
    },
    [mutateConversation, updateSettings],
  );

  const upsertPersona = useCallback(
    async (persona: PersonaPreset) => {
      const list = settingsRef.current.personas;
      const exists = list.some((p) => p.id === persona.id);
      const nextPersonas = exists
        ? list.map((p) => (p.id === persona.id ? persona : p))
        : [...list, persona];
      await updateSettings({ ...settingsRef.current, personas: nextPersonas });
    },
    [updateSettings],
  );

  const deletePersona = useCallback(
    async (personaId: string) => {
      const nextPersonas = settingsRef.current.personas.filter((p) => p.id !== personaId);
      await updateSettings({
        ...settingsRef.current,
        personas: nextPersonas,
        activePersonaId:
          settingsRef.current.activePersonaId === personaId
            ? DEFAULT_SETTINGS.activePersonaId
            : settingsRef.current.activePersonaId,
      });
    },
    [updateSettings],
  );

  const addMemory = useCallback(
    async (content: string, category: MemoryEntry['category'] = 'preference') => {
      const trimmed = content.trim();
      if (!trimmed) return;
      const entry: MemoryEntry = {
        id: crypto.randomUUID(),
        content: trimmed,
        category,
        enabled: true,
        createdAt: Date.now(),
      };
      await updateSettings({
        ...settingsRef.current,
        memories: [entry, ...settingsRef.current.memories],
      });
    },
    [updateSettings],
  );

  const toggleMemory = useCallback(
    async (id: string) => {
      await updateSettings({
        ...settingsRef.current,
        memories: settingsRef.current.memories.map((m) =>
          m.id === id ? { ...m, enabled: !m.enabled } : m,
        ),
      });
    },
    [updateSettings],
  );

  const deleteMemory = useCallback(
    async (id: string) => {
      await updateSettings({
        ...settingsRef.current,
        memories: settingsRef.current.memories.filter((m) => m.id !== id),
      });
    },
    [updateSettings],
  );

  const upsertPromptTemplate = useCallback(
    async (tpl: PromptTemplate) => {
      const list = settingsRef.current.promptTemplates;
      const exists = list.some((t) => t.id === tpl.id);
      const nextTpls = exists ? list.map((t) => (t.id === tpl.id ? tpl : t)) : [...list, tpl];
      await updateSettings({ ...settingsRef.current, promptTemplates: nextTpls });
    },
    [updateSettings],
  );

  const deletePromptTemplate = useCallback(
    async (id: string) => {
      await updateSettings({
        ...settingsRef.current,
        promptTemplates: settingsRef.current.promptTemplates.filter((t) => t.id !== id),
      });
    },
    [updateSettings],
  );

  const exportConversationMarkdown = useCallback(
    (conversationId?: string) => {
      const targetId = conversationId ?? activeIdRef.current;
      const conv = conversationsRef.current.find((c) => c.id === targetId);
      if (!conv) {
        pushToast({ kind: 'warning', message: 'No active conversation to export.' });
        return;
      }
      triggerMarkdownDownload(conv);
      pushToast({ kind: 'success', message: `Exported "${conv.title}" as Markdown.` });
    },
    [pushToast],
  );

  const compactActiveConversation = useCallback(() => {
    const curId = activeIdRef.current;
    const conv = conversationsRef.current.find((c) => c.id === curId);
    if (!conv) {
      pushToast({ kind: 'info', message: 'Start a conversation before compacting context.' });
      return;
    }
    const md = buildConversationMarkdown(conv);
    const trimmedSummary = md.slice(0, 6000);
    const nextConv: Conversation = {
      ...createEmptyConversation(conv.selectedModelId, conv.orchestrationMode ?? 'single'),
      title: `[Compact] ${conv.title}`.slice(0, 120),
      ...(conv.projectId ? { projectId: conv.projectId } : {}),
      ...(conv.personaId ? { personaId: conv.personaId } : {}),
      draft:
        `Continue from this compacted conversation context (keep prior architectural decisions and constraints):\n\n` +
        `${trimmedSummary}\n\nNext task: `,
    };
    commitConversation((prev) => [nextConv, ...prev], nextConv);
    setActiveConversationId(nextConv.id);
    setActiveArtifact(null);
    pushToast({
      kind: 'success',
      title: 'Conversation Compacted',
      message: 'Created a fresh clean context seeded with your conversation summary.',
    });
  }, [commitConversation, pushToast]);

  const activeProject = useMemo(() => {
    const projectId = activeConversation?.projectId ?? settings.activeProjectId;
    return projectId ? settings.projects.find((p) => p.id === projectId) ?? null : null;
  }, [activeConversation?.projectId, settings.activeProjectId, settings.projects]);

  const activePersona = useMemo(() => {
    const personaId = activeConversation?.personaId ?? settings.activePersonaId;
    return settings.personas.find((p) => p.id === personaId) ?? settings.personas[0] ?? null;
  }, [activeConversation?.personaId, settings.activePersonaId, settings.personas]);

  const importChatsFromJson = useCallback(
    async (rawJson: string): Promise<number> => {
      const parsed = parseImportJson(rawJson);
      const existingById = new Map(conversationsRef.current.map((c) => [c.id, c]));
      for (const imported of parsed.conversations) {
        existingById.set(imported.id, imported);
      }
      const merged = sortConversations(Array.from(existingById.values()));
      conversationsRef.current = merged;
      setConversations(merged);
      await saveManyConversations(parsed.conversations);
      if (parsed.settings) {
        await updateSettings(parsed.settings);
      }
      if (!activeIdRef.current && merged.length > 0) {
        setActiveConversationId(merged[0]!.id);
      }
      publishSyncEvent({ type: 'conversations_changed' });
      return parsed.conversations.length;
    },
    [updateSettings],
  );

  const clearAllChats = useCallback(async () => {
    for (const convId of controllersRef.current.keys()) {
      stopStreaming(convId);
    }
    conversationsRef.current = [];
    setConversations([]);
    setActiveConversationId(null);
    setActiveArtifact(null);
    setDraftAttachments([]);
    await clearAllConversationsFromStorage();
    publishSyncEvent({ type: 'conversations_changed' });
  }, [stopStreaming]);

  const isActiveStreaming = Boolean(
    activeConversationId && streamingIds.has(activeConversationId),
  );

  const value: ChatContextValue = {
    isHydrating,
    models,
    modelsLoading,
    mockMode,
    agentsInfo,
    keyHealth,
    killSwitch,
    inspectedTrace,
    setInspectedTrace,
    inspectorOpen,
    setInspectorOpen,
    conversations,
    activeConversation,
    activeBranch,
    settings,
    activeProject,
    activePersona,
    unassignedDraft,
    setUnassignedDraft,
    composerFocusTick,
    requestComposerInsert,
    toasts,
    activeArtifact,
    streamingConversationIds: streamingIds,
    isActiveStreaming,
    srAnnouncement,
    draftAttachments,
    setDraftAttachments,
    setActiveArtifact,
    pushToast,
    dismissToast,
    createNewChat,
    selectConversation,
    renameConversation,
    togglePinConversation,
    deleteConversation,
    setConversationModel,
    setConversationMode,
    setConversationDepth,
    setConversationProject,
    setConversationPersona,
    toggleCompareMode,
    updateDraft,
    switchBranch,
    setMessageFeedback,
    preferredModelId: defaultModelId,
    setPreferredModelId,
    preferredMode,
    setPreferredMode,
    preferredDepth,
    setPreferredDepth,
    preferredCompareMode,
    togglePreferredCompareMode,
    sendMessage,
    stopStreaming,
    regenerateAssistant,
    continueAssistant,
    editUserMessage,
    selectCompareWinner,
    updateSettings,
    setActiveProject,
    upsertProject,
    deleteProject,
    setActivePersona,
    upsertPersona,
    deletePersona,
    addMemory,
    toggleMemory,
    deleteMemory,
    upsertPromptTemplate,
    deletePromptTemplate,
    exportAllChats,
    exportConversationMarkdown,
    compactActiveConversation,
    importChatsFromJson,
    clearAllChats,
    refreshModels,
    refreshAgentHealth,
    resetKeyHealth,
    toggleKillSwitch,
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useChatStore(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChatStore must be used inside ChatProvider');
  return ctx;
}

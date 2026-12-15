import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Brain,
  Database,
  Download,
  FileText,
  FolderKanban,
  Plus,
  RotateCcw,
  Sliders,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { DEFAULT_BUDGET_OVERRIDES, DEFAULT_SYSTEM_PROMPT } from '../lib/constants';
import { useChatStore } from '../store/chatStore';
import type {
  AppSettings,
  MemoryEntry,
  OrchestrationMode,
  PersonaPreset,
  ProjectWorkspace,
  PromptTemplate,
  ThemeMode,
} from '../types/chat';

export type SettingsTab = 'general' | 'projects' | 'personas' | 'prompts' | 'data';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
}

const MODE_OPTIONS: Array<{ value: '' | OrchestrationMode; label: string }> = [
  { value: '', label: 'Keep current mode' },
  { value: 'single', label: 'Single Model' },
  { value: 'auto', label: 'Auto Router' },
  { value: 'pipeline', label: 'Pipeline' },
  { value: 'parallel', label: 'Parallel DAG' },
  { value: 'debate', label: 'Debate' },
  { value: 'writer-critic', label: 'Writer-Critic' },
  { value: 'deep-research', label: 'Deep Research' },
];

export function SettingsModal({ isOpen, initialTab = 'general', onClose }: SettingsModalProps) {
  const { settings } = useChatStore();

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <SettingsDialogBody
      key={`${initialTab}-open`}
      initialTab={initialTab}
      initialSettings={settings}
      onClose={onClose}
    />
  );
}

function SettingsDialogBody({
  initialSettings,
  initialTab,
  onClose,
}: {
  initialSettings: Required<AppSettings>;
  initialTab: SettingsTab;
  onClose: () => void;
}) {
  const {
    models,
    conversations,
    activeConversation,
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
    importChatsFromJson,
    clearAllChats,
    requestComposerInsert,
    pushToast,
  } = useChatStore();

  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [draft, setDraft] = useState<Required<AppSettings>>(initialSettings);
  const [confirmClear, setConfirmClear] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const projectFileRef = useRef<HTMLInputElement | null>(null);

  // New project form
  const [newProjName, setNewProjName] = useState('');
  const [newProjDesc, setNewProjDesc] = useState('');
  const [newProjInstr, setNewProjInstr] = useState('');
  const [newProjMode, setNewProjMode] = useState<'' | OrchestrationMode>('');
  const [docTargetProjectId, setDocTargetProjectId] = useState<string | null>(null);
  const [snippetTitle, setSnippetTitle] = useState('');
  const [snippetBody, setSnippetBody] = useState('');

  // New persona form
  const [newPersonaName, setNewPersonaName] = useState('');
  const [newPersonaDesc, setNewPersonaDesc] = useState('');
  const [newPersonaPrompt, setNewPersonaPrompt] = useState('');
  const [newPersonaMode, setNewPersonaMode] = useState<'' | OrchestrationMode>('');

  // New memory form
  const [newMemoryText, setNewMemoryText] = useState('');
  const [newMemoryCategory, setNewMemoryCategory] = useState<MemoryEntry['category']>('preference');

  // New prompt template form
  const [newTplTitle, setNewTplTitle] = useState('');
  const [newTplCategory, setNewTplCategory] = useState<PromptTemplate['category']>('coding');
  const [newTplDesc, setNewTplDesc] = useState('');
  const [newTplPrompt, setNewTplPrompt] = useState('');
  const [newTplMode, setNewTplMode] = useState<'' | OrchestrationMode>('');

  const enabledModels = models.filter((m) => m.enabled);
  const budgets = draft.budgetOverrides ?? DEFAULT_BUDGET_OVERRIDES;

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    const sanitized: Required<AppSettings> = {
      ...initialSettings,
      ...draft,
      systemPrompt: draft.systemPrompt.trim() || DEFAULT_SYSTEM_PROMPT,
      temperature: Math.min(2, Math.max(0, Number(draft.temperature) || 0)),
      maxTokens: Math.min(200000, Math.max(1, Math.floor(Number(draft.maxTokens) || 4096))),
      theme: draft.theme,
      budgetOverrides: {
        maxAgentCalls: Math.min(20, Math.max(1, Math.floor(budgets.maxAgentCalls || 8))),
        maxTotalTokens: Math.min(1_000_000, Math.max(500, Math.floor(budgets.maxTotalTokens || 48000))),
        maxWallTimeMs: Math.min(600_000, Math.max(2000, Math.floor(budgets.maxWallTimeMs || 120000))),
        maxLoopIterations: Math.min(5, Math.max(1, Math.floor(budgets.maxLoopIterations || 2))),
        maxConcurrency: Math.min(8, Math.max(1, Math.floor(budgets.maxConcurrency || 3))),
      },
    };
    await updateSettings(sanitized);
    pushToast({ kind: 'success', message: 'Settings saved locally.' });
    onClose();
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const count = await importChatsFromJson(text);
      pushToast({
        kind: 'success',
        message: `Imported ${count} conversation(s) cleanly.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Import failed',
        message: err instanceof Error ? err.message : 'Invalid JSON backup file.',
      });
    }
  };

  const handleCreateProject = async () => {
    const name = newProjName.trim();
    if (!name) return;
    const proj: ProjectWorkspace = {
      id: `proj-${crypto.randomUUID().slice(0, 8)}`,
      name,
      description: newProjDesc.trim(),
      systemInstructions: newProjInstr.trim(),
      ...(newProjMode ? { defaultMode: newProjMode } : {}),
      knowledgeDocs: [],
      createdAt: 0,
      updatedAt: 0,
    };
    await upsertProject(proj);
    await setActiveProject(proj.id);
    setNewProjName('');
    setNewProjDesc('');
    setNewProjInstr('');
    setNewProjMode('');
    pushToast({ kind: 'success', message: `Project "${proj.name}" created and selected.` });
  };

  const handleUploadProjectDocs = async (projectId: string, files: FileList | null) => {
    if (!files || files.length === 0) return;
    const proj = initialSettings.projects.find((p) => p.id === projectId);
    if (!proj) return;
    const addedDocs = [...proj.knowledgeDocs];
    for (const file of Array.from(files).slice(0, 6)) {
      const text = (await file.text()).slice(0, 50_000);
      addedDocs.push({
        id: crypto.randomUUID(),
        name: file.name,
        content: text,
        addedAt: 0,
      });
    }
    await upsertProject({ ...proj, knowledgeDocs: addedDocs, updatedAt: 0 });
    pushToast({ kind: 'success', message: `Added ${files.length} doc(s) to "${proj.name}".` });
  };

  const handleAddProjectSnippet = async (projectId: string) => {
    const proj = initialSettings.projects.find((p) => p.id === projectId);
    if (!proj || !snippetTitle.trim() || !snippetBody.trim()) return;
    await upsertProject({
      ...proj,
      knowledgeDocs: [
        ...proj.knowledgeDocs,
        {
          id: crypto.randomUUID(),
          name: snippetTitle.trim(),
          content: snippetBody.trim().slice(0, 50_000),
          addedAt: 0,
        },
      ],
      updatedAt: 0,
    });
    setSnippetTitle('');
    setSnippetBody('');
    setDocTargetProjectId(null);
    pushToast({ kind: 'success', message: 'Knowledge snippet saved to project.' });
  };

  const handleRemoveProjectDoc = async (projectId: string, docId: string) => {
    const proj = initialSettings.projects.find((p) => p.id === projectId);
    if (!proj) return;
    await upsertProject({
      ...proj,
      knowledgeDocs: proj.knowledgeDocs.filter((d) => d.id !== docId),
      updatedAt: 0,
    });
  };

  const handleCreatePersona = async () => {
    if (!newPersonaName.trim() || !newPersonaPrompt.trim()) return;
    const persona: PersonaPreset = {
      id: `persona-${crypto.randomUUID().slice(0, 8)}`,
      name: newPersonaName.trim(),
      description: newPersonaDesc.trim() || 'Custom assistant persona',
      systemPrompt: newPersonaPrompt.trim(),
      ...(newPersonaMode ? { preferredMode: newPersonaMode } : {}),
      builtIn: false,
    };
    await upsertPersona(persona);
    await setActivePersona(persona.id);
    setNewPersonaName('');
    setNewPersonaDesc('');
    setNewPersonaPrompt('');
    setNewPersonaMode('');
    pushToast({ kind: 'success', message: `Persona "${persona.name}" created & activated.` });
  };

  const handleCreateTemplate = async () => {
    if (!newTplTitle.trim() || !newTplPrompt.trim()) return;
    const tpl: PromptTemplate = {
      id: `tpl-${crypto.randomUUID().slice(0, 8)}`,
      title: newTplTitle.trim(),
      category: newTplCategory,
      description: newTplDesc.trim() || 'Custom prompt template',
      prompt: newTplPrompt.trim(),
      ...(newTplMode ? { recommendedMode: newTplMode } : {}),
    };
    await upsertPromptTemplate(tpl);
    setNewTplTitle('');
    setNewTplDesc('');
    setNewTplPrompt('');
    setNewTplMode('');
    pushToast({ kind: 'success', message: `Saved prompt template "${tpl.title}".` });
  };

  const TABS: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
    { id: 'general', label: 'General & Budgets', icon: <Sliders className="h-3.5 w-3.5" /> },
    { id: 'projects', label: `Projects (${initialSettings.projects.length})`, icon: <FolderKanban className="h-3.5 w-3.5" /> },
    { id: 'personas', label: 'Personas & Memory', icon: <UserCheck className="h-3.5 w-3.5" /> },
    { id: 'prompts', label: 'Prompt Library', icon: <BookOpen className="h-3.5 w-3.5" /> },
    { id: 'data', label: 'Data & Backup', icon: <Database className="h-3.5 w-3.5" /> },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h2 id="settings-title" className="text-base font-semibold text-[var(--text-primary)]">
            Workspace Settings, Projects &amp; Local Data
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 px-5 py-2.5 text-xs">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition ${
                tab === t.id
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs border border-[var(--border-subtle)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* Tab Body */}
        {tab === 'general' && (
          <form onSubmit={handleSaveGeneral} className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-sm">
            {/* System Prompt */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="sys-prompt" className="font-medium text-[var(--text-primary)]">
                  System Prompt
                </label>
                <button
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, systemPrompt: DEFAULT_SYSTEM_PROMPT }))}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset to default
                </button>
              </div>
              <textarea
                id="sys-prompt"
                rows={4}
                value={draft.systemPrompt}
                onChange={(e) => setDraft((d) => ({ ...d, systemPrompt: e.target.value }))}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3 text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            {/* Temperature & Max Tokens */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="temp-range" className="mb-1.5 block font-medium text-[var(--text-primary)]">
                  Temperature ({draft.temperature.toFixed(1)})
                </label>
                <input
                  id="temp-range"
                  type="range"
                  min={0}
                  max={2}
                  step={0.1}
                  value={draft.temperature}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, temperature: Number.parseFloat(e.target.value) }))
                  }
                  className="w-full accent-[var(--accent)]"
                />
                <div className="mt-1 flex justify-between text-[11px] text-[var(--text-muted)]">
                  <span>0.0 Precise</span>
                  <span>1.0 Balanced</span>
                  <span>2.0 Creative</span>
                </div>
              </div>

              <div>
                <label htmlFor="max-tokens" className="mb-1.5 block font-medium text-[var(--text-primary)]">
                  Max Output Tokens
                </label>
                <input
                  id="max-tokens"
                  type="number"
                  min={64}
                  max={200000}
                  step={64}
                  value={draft.maxTokens}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      maxTokens: Number.parseInt(e.target.value || '4096', 10),
                    }))
                  }
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>

            {/* Custom Compare Model Pair */}
            {enabledModels.length >= 2 && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3.5">
                <div className="mb-2 text-xs font-semibold text-[var(--text-primary)]">
                  Compare Mode Pair (Side-by-Side)
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <select
                    aria-label="Compare model left"
                    value={draft.compareModelIds[0] ?? enabledModels[0]?.id ?? ''}
                    onChange={(e) => {
                      const second = draft.compareModelIds[1] ?? enabledModels[1]?.id ?? '';
                      setDraft((d) => ({ ...d, compareModelIds: [e.target.value, second] }));
                    }}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    {enabledModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        Left: {m.displayName}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Compare model right"
                    value={draft.compareModelIds[1] ?? enabledModels[1]?.id ?? ''}
                    onChange={(e) => {
                      const first = draft.compareModelIds[0] ?? enabledModels[0]?.id ?? '';
                      setDraft((d) => ({ ...d, compareModelIds: [first, e.target.value] }));
                    }}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    {enabledModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        Right: {m.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Multi-Agent Budget Overrides */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Multi-Agent Safety Budgets (Per Request)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft((d) => ({ ...d, budgetOverrides: { ...DEFAULT_BUDGET_OVERRIDES } }))
                  }
                  className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                >
                  Reset defaults
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 text-xs">
                <label className="block">
                  <span className="text-[11px] text-[var(--text-muted)]">Max agent calls (1-20)</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={budgets.maxAgentCalls}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        budgetOverrides: {
                          ...budgets,
                          maxAgentCalls: Number.parseInt(e.target.value || '8', 10),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-[var(--text-muted)]">Max total tokens</span>
                  <input
                    type="number"
                    min={500}
                    max={1000000}
                    step={1000}
                    value={budgets.maxTotalTokens}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        budgetOverrides: {
                          ...budgets,
                          maxTotalTokens: Number.parseInt(e.target.value || '48000', 10),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-[var(--text-muted)]">Max concurrency (1-8)</span>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={budgets.maxConcurrency}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        budgetOverrides: {
                          ...budgets,
                          maxConcurrency: Number.parseInt(e.target.value || '3', 10),
                        },
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                  />
                </label>
              </div>
            </div>

            {/* Theme */}
            <div>
              <span className="mb-1.5 block font-medium text-[var(--text-primary)]">Appearance</span>
              <div className="grid grid-cols-3 gap-2">
                {(['system', 'light', 'dark'] as ThemeMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, theme: mode }))}
                    className={`rounded-xl border px-3 py-2 text-xs font-medium capitalize transition ${
                      draft.theme === mode
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
              >
                Save settings
              </button>
            </div>
          </form>
        )}

        {tab === 'projects' && (
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
            <p className="text-[var(--text-secondary)]">
              Create Claude-style Project Workspaces with dedicated system instructions and pinned
              knowledge docs automatically injected into chats inside that project.
            </p>

            {/* Existing projects */}
            <div className="space-y-3">
              {initialSettings.projects.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-center text-[var(--text-muted)]">
                  No project workspaces yet. Create one below.
                </div>
              ) : (
                initialSettings.projects.map((proj) => {
                  const isActive = initialSettings.activeProjectId === proj.id;
                  return (
                    <div
                      key={proj.id}
                      className={`rounded-xl border p-3.5 ${
                        isActive
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]/30'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-main)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[var(--text-primary)]">{proj.name}</div>
                          {proj.description && (
                            <div className="text-[11px] text-[var(--text-secondary)]">{proj.description}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void setActiveProject(isActive ? null : proj.id)}
                            className={`rounded-lg px-2.5 py-1 font-medium ${
                              isActive
                                ? 'bg-[var(--accent)] text-white'
                                : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                            }`}
                          >
                            {isActive ? 'Active (Click to clear)' : 'Select Workspace'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDocTargetProjectId(proj.id);
                              projectFileRef.current?.click();
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                          >
                            <Upload className="h-3 w-3" />
                            <span>Add File</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDocTargetProjectId((prev) => (prev === proj.id ? null : proj.id))
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                          >
                            <Plus className="h-3 w-3" />
                            <span>Snippet</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteProject(proj.id)}
                            aria-label={`Delete project ${proj.name}`}
                            className="rounded-lg p-1 text-red-600 hover:bg-red-500/10 dark:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {proj.knowledgeDocs.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {proj.knowledgeDocs.map((doc) => (
                            <span
                              key={doc.id}
                              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px]"
                            >
                              <FileText className="h-3 w-3 text-[var(--accent)]" />
                              <span className="max-w-[160px] truncate">{doc.name}</span>
                              <button
                                type="button"
                                onClick={() => void handleRemoveProjectDoc(proj.id, doc.id)}
                                className="text-[var(--text-muted)] hover:text-red-500"
                                aria-label={`Remove ${doc.name}`}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      {docTargetProjectId === proj.id && (
                        <div className="mt-3 space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                          <input
                            type="text"
                            placeholder="Snippet doc title (e.g. API Schema.md)"
                            value={snippetTitle}
                            onChange={(e) => setSnippetTitle(e.target.value)}
                            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 py-1.5"
                          />
                          <textarea
                            rows={3}
                            placeholder="Paste code, spec, or docs..."
                            value={snippetBody}
                            onChange={(e) => setSnippetBody(e.target.value)}
                            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] p-2 font-mono text-[11px]"
                          />
                          <button
                            type="button"
                            onClick={() => void handleAddProjectSnippet(proj.id)}
                            className="rounded-lg bg-[var(--accent)] px-3 py-1 font-medium text-white"
                          >
                            Save Knowledge Snippet
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <input
              ref={projectFileRef}
              type="file"
              multiple
              accept=".txt,.md,.ts,.tsx,.js,.jsx,.json,.py,.go,.rs,.css,.html"
              className="hidden"
              onChange={(e) => {
                if (docTargetProjectId) {
                  void handleUploadProjectDocs(docTargetProjectId, e.target.files);
                }
                e.target.value = '';
              }}
            />

            {/* Create new project */}
            <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3.5">
              <div className="font-semibold text-[var(--text-primary)]">Create New Project</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  placeholder="Project name (e.g. SaaS Billing Rewrite)"
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                />
                <select
                  value={newProjMode}
                  onChange={(e) => setNewProjMode(e.target.value as '' | OrchestrationMode)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                >
                  {MODE_OPTIONS.map((m) => (
                    <option key={m.label} value={m.value}>
                      Default mode: {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                placeholder="Short description"
                value={newProjDesc}
                onChange={(e) => setNewProjDesc(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
              />
              <textarea
                rows={3}
                placeholder="Project-specific instructions & coding conventions..."
                value={newProjInstr}
                onChange={(e) => setNewProjInstr(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
              />
              <button
                type="button"
                onClick={() => void handleCreateProject()}
                disabled={!newProjName.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 font-semibold text-white disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create Project</span>
              </button>
            </div>
          </div>
        )}

        {tab === 'personas' && (
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
            {/* Personas section */}
            <div className="space-y-2.5">
              <div className="font-semibold text-[var(--text-primary)]">Active Persona Preset</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {initialSettings.personas.map((p) => {
                  const isActive = initialSettings.activePersonaId === p.id;
                  return (
                    <div
                      key={p.id}
                      className={`flex flex-col justify-between rounded-xl border p-3 ${
                        isActive
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]/35'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-main)]'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--text-primary)]">{p.name}</span>
                          {!p.builtIn && (
                            <button
                              type="button"
                              onClick={() => void deletePersona(p.id)}
                              className="text-red-500 hover:underline"
                              aria-label={`Delete persona ${p.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{p.description}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void setActivePersona(p.id)}
                        className={`mt-2.5 rounded-lg px-2.5 py-1 font-medium ${
                          isActive
                            ? 'bg-[var(--accent)] text-white'
                            : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                        }`}
                      >
                        {isActive ? 'Active Persona' : 'Activate'}
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Add custom persona */}
              <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3">
                <div className="font-semibold text-[var(--text-primary)]">Add Custom Persona</div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    placeholder="Persona name"
                    value={newPersonaName}
                    onChange={(e) => setNewPersonaName(e.target.value)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                  />
                  <select
                    value={newPersonaMode}
                    onChange={(e) => setNewPersonaMode(e.target.value as '' | OrchestrationMode)}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                  >
                    {MODE_OPTIONS.map((m) => (
                      <option key={m.label} value={m.value}>
                        Preferred mode: {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  placeholder="Short description"
                  value={newPersonaDesc}
                  onChange={(e) => setNewPersonaDesc(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                />
                <textarea
                  rows={2}
                  placeholder="Persona system instructions..."
                  value={newPersonaPrompt}
                  onChange={(e) => setNewPersonaPrompt(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2"
                />
                <button
                  type="button"
                  onClick={() => void handleCreatePersona()}
                  disabled={!newPersonaName.trim() || !newPersonaPrompt.trim()}
                  className="rounded-lg bg-[var(--accent)] px-3 py-1.5 font-semibold text-white disabled:opacity-50"
                >
                  Save Persona
                </button>
              </div>
            </div>

            {/* Persistent Memory */}
            <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                  <Brain className="h-4 w-4 text-[var(--accent)]" />
                  <span>Persistent Browser Memory ({initialSettings.memories.length})</span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-[11px]">
                  <input
                    type="checkbox"
                    checked={initialSettings.memoryEnabled}
                    onChange={(e) =>
                      void updateSettings({ ...initialSettings, memoryEnabled: e.target.checked })
                    }
                  />
                  <span>Inject active memories into prompts</span>
                </label>
              </div>

              <div className="flex gap-2">
                <select
                  aria-label="Memory category"
                  value={newMemoryCategory}
                  onChange={(e) => setNewMemoryCategory(e.target.value as MemoryEntry['category'])}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2 py-1.5"
                >
                  <option value="preference">Preference</option>
                  <option value="project">Project</option>
                  <option value="style">Style</option>
                  <option value="fact">Fact</option>
                </select>
                <input
                  type="text"
                  placeholder="e.g. Always use TypeScript strict mode and Vitest"
                  value={newMemoryText}
                  onChange={(e) => setNewMemoryText(e.target.value)}
                  className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 py-1.5"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (newMemoryText.trim()) {
                      void addMemory(newMemoryText, newMemoryCategory);
                      setNewMemoryText('');
                    }
                  }}
                  className="rounded-lg bg-[var(--accent)] px-3 py-1.5 font-semibold text-white"
                >
                  Add
                </button>
              </div>

              {initialSettings.memories.length > 0 && (
                <ul className="space-y-1.5">
                  {initialSettings.memories.map((mem) => (
                    <li
                      key={mem.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 py-1.5"
                    >
                      <label className="flex flex-1 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={mem.enabled}
                          onChange={() => void toggleMemory(mem.id)}
                        />
                        <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px]">
                          {mem.category}
                        </span>
                        <span className={mem.enabled ? '' : 'line-through opacity-50'}>
                          {mem.content}
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => void deleteMemory(mem.id)}
                        aria-label="Delete memory"
                        className="text-[var(--text-muted)] hover:text-red-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {tab === 'prompts' && (
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
            <div className="space-y-2">
              {initialSettings.promptTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[var(--text-primary)]">{tpl.title}</span>
                      <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] uppercase">
                        {tpl.category}
                      </span>
                      {tpl.recommendedMode && (
                        <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                          {tpl.recommendedMode}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          requestComposerInsert(tpl.prompt, tpl.recommendedMode);
                          onClose();
                        }}
                        className="rounded-lg bg-[var(--accent)] px-2.5 py-1 font-medium text-white"
                      >
                        Insert
                      </button>
                      <button
                        type="button"
                        onClick={() => void deletePromptTemplate(tpl.id)}
                        className="rounded p-1 text-[var(--text-muted)] hover:text-red-500"
                        aria-label={`Delete template ${tpl.title}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-[var(--text-secondary)]">
                    {tpl.prompt}
                  </p>
                </div>
              ))}
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-3.5">
              <div className="font-semibold text-[var(--text-primary)]">Save New Prompt Template</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  placeholder="Template title"
                  value={newTplTitle}
                  onChange={(e) => setNewTplTitle(e.target.value)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                />
                <select
                  value={newTplCategory}
                  onChange={(e) => setNewTplCategory(e.target.value as PromptTemplate['category'])}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                >
                  <option value="coding">Coding</option>
                  <option value="research">Research</option>
                  <option value="architecture">Architecture</option>
                  <option value="review">Review</option>
                  <option value="writing">Writing</option>
                </select>
                <select
                  value={newTplMode}
                  onChange={(e) => setNewTplMode(e.target.value as '' | OrchestrationMode)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                >
                  {MODE_OPTIONS.map((m) => (
                    <option key={m.label} value={m.value}>
                      Mode: {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                placeholder="Short description"
                value={newTplDesc}
                onChange={(e) => setNewTplDesc(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
              />
              <textarea
                rows={3}
                placeholder="Template body (use {{variable}} placeholders if needed)"
                value={newTplPrompt}
                onChange={(e) => setNewTplPrompt(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={() => void handleCreateTemplate()}
                disabled={!newTplTitle.trim() || !newTplPrompt.trim()}
                className="rounded-lg bg-[var(--accent)] px-3 py-1.5 font-semibold text-white disabled:opacity-50"
              >
                Add Template
              </button>
            </div>
          </div>
        )}

        {tab === 'data' && (
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
            <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-main)] p-4">
              <div className="font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Browser Storage ({conversations.length} saved chat{conversations.length === 1 ? '' : 's'})
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={exportAllChats}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                >
                  <Download className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Export All JSON
                </button>

                {activeConversation && (
                  <button
                    type="button"
                    onClick={() => exportConversationMarkdown(activeConversation.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                  >
                    <FileText className="h-3.5 w-3.5 text-[var(--accent)]" />
                    Export Active Chat (.md)
                  </button>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleImportFile(file);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                >
                  <Upload className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Import JSON
                </button>

                {!confirmClear ? (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 font-medium text-red-700 hover:bg-red-500/20 dark:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear all data
                  </button>
                ) : (
                  <div className="ml-auto flex items-center gap-2 rounded-xl border border-red-500/50 bg-red-500/15 px-3 py-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
                    <span className="font-medium text-red-800 dark:text-red-200">Delete all chats?</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await clearAllChats();
                        setConfirmClear(false);
                        pushToast({ kind: 'info', message: 'All local chats cleared.' });
                      }}
                      className="rounded-lg bg-red-600 px-2 py-1 font-semibold text-white hover:bg-red-700"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="rounded-lg px-2 py-1 text-[var(--text-secondary)] hover:underline"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

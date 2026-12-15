import { useCallback, useMemo, useRef, useState } from 'react';
import { AgentInspectorModal } from './components/AgentInspectorModal';
import { ArtifactPanel } from './components/ArtifactPanel';
import { Composer } from './components/Composer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MessageList } from './components/MessageList';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { ToastContainer } from './components/ToastContainer';
import { TopBar } from './components/TopBar';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useTheme } from './hooks/useTheme';
import { ChatProvider, useChatStore } from './store/chatStore';

function ChatShell() {
  const {
    settings,
    activeArtifact,
    srAnnouncement,
    isActiveStreaming,
    setActiveArtifact,
    createNewChat,
    stopStreaming,
  } = useChatStore();

  useTheme(settings.theme);

  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const openSettings = useCallback((tab: SettingsTab = 'general') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  const handleSearchShortcut = useCallback(() => {
    setSidebarOpen(true);
    setTimeout(() => {
      searchInputRef.current?.focus();
    }, 30);
  }, []);

  const handleNewChatShortcut = useCallback(() => {
    createNewChat();
  }, [createNewChat]);

  const handleEscapeShortcut = useCallback(() => {
    if (isActiveStreaming) {
      stopStreaming();
    } else if (activeArtifact) {
      setActiveArtifact(null);
    }
  }, [activeArtifact, isActiveStreaming, setActiveArtifact, stopStreaming]);

  const shortcutHandlers = useMemo(
    () => ({
      onSearch: handleSearchShortcut,
      onNewChat: handleNewChatShortcut,
      onEscape: handleEscapeShortcut,
    }),
    [handleEscapeShortcut, handleNewChatShortcut, handleSearchShortcut],
  );

  useKeyboardShortcuts(shortcutHandlers);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-main)] text-[var(--text-primary)]">
      {/* Screen-reader live region for streaming status */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {srAnnouncement}
      </div>

      <Sidebar
        isOpen={sidebarOpen}
        onCloseMobile={() => {
          if (window.innerWidth < 1024) setSidebarOpen(false);
        }}
        onOpenSettings={openSettings}
        searchInputRef={searchInputRef}
      />

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen((o) => !o)}
          onOpenSettings={() => openSettings('general')}
        />

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <MessageList />
            <Composer />
          </div>

          <ArtifactPanel
            artifact={activeArtifact}
            onClose={() => setActiveArtifact(null)}
          />
        </div>
      </main>

      <SettingsModal
        isOpen={settingsOpen}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
      />
      <AgentInspectorModal />
      <ToastContainer />
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <ChatProvider>
        <ChatShell />
      </ChatProvider>
    </ErrorBoundary>
  );
}

export default App;

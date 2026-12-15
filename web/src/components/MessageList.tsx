import { ArrowDown } from 'lucide-react';
import { useAutoScroll } from '../hooks/useAutoScroll';
import { useChatStore } from '../store/chatStore';
import { CompareView } from './CompareView';
import { EmptyState } from './EmptyState';
import { MessageItem } from './MessageItem';

export function MessageList() {
  const { isHydrating, activeConversation, activeBranch } = useChatStore();

  const lastMessage = activeBranch[activeBranch.length - 1]?.message;
  const scrollKey = `${activeConversation?.id ?? 'none'}-${activeBranch.length}-${lastMessage?.text.length ?? 0}`;
  const { scrollRef, isAtBottom, handleScroll, scrollToBottom } = useAutoScroll(scrollKey);

  const hasCompareRow = activeBranch.some((b) => Boolean(b.compareSiblings));

  if (isHydrating) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5 px-4 py-8">
        <div className="h-14 w-2/3 animate-pulse self-end rounded-2xl bg-[var(--bg-elevated)]" />
        <div className="h-32 w-full animate-pulse rounded-2xl bg-[var(--bg-elevated)]" />
        <div className="h-24 w-5/6 animate-pulse rounded-2xl bg-[var(--bg-elevated)]" />
      </div>
    );
  }

  return (
    <div className="relative flex-1 overflow-hidden">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex h-full flex-col overflow-y-auto px-3 py-6 sm:px-6"
      >
        {!activeConversation || activeBranch.length === 0 ? (
          <EmptyState />
        ) : (
          <div
            className={`mx-auto flex w-full flex-col gap-6 pb-8 ${
              hasCompareRow ? 'max-w-6xl' : 'max-w-[768px]'
            }`}
          >
            {activeBranch.map((node) =>
              node.compareSiblings && node.compareSiblings.length > 1 ? (
                <CompareView
                  key={node.message.id}
                  conversationId={activeConversation.id}
                  node={node}
                />
              ) : (
                <MessageItem
                  key={node.message.id}
                  conversationId={activeConversation.id}
                  node={node}
                />
              ),
            )}
          </div>
        )}
      </div>

      {!isAtBottom && activeBranch.length > 0 && (
        <button
          type="button"
          onClick={() => scrollToBottom('smooth')}
          aria-label="Jump to bottom"
          className="absolute bottom-4 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-md transition hover:bg-[var(--bg-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <ArrowDown className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>Jump to bottom</span>
        </button>
      )}
    </div>
  );
}

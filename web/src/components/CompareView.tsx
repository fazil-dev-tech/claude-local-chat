import { useChatStore } from '../store/chatStore';
import type { ActiveBranchNode } from '../types/chat';
import { MessageItem } from './MessageItem';

interface CompareViewProps {
  conversationId: string;
  node: ActiveBranchNode;
}

export function CompareView({ conversationId, node }: CompareViewProps) {
  const { selectCompareWinner } = useChatStore();
  const siblings = node.compareSiblings ?? [node.message];
  const parentId = node.message.parentId ?? '';

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="compare-view">
      {siblings.map((msg) => (
        <MessageItem
          key={msg.id}
          conversationId={conversationId}
          node={node}
          overrideMessage={msg}
          isCompareCard
          isSelectedCompare={msg.id === node.message.id}
          onSelectCompare={() => {
            if (parentId) {
              selectCompareWinner(conversationId, parentId, msg.id);
            }
          }}
        />
      ))}
    </div>
  );
}

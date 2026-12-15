import { ROOT_PARENT_KEY } from './constants';
import type { ActiveBranchNode, Conversation, StoredMessage } from '../types/chat';

export function getActiveBranch(conv: Conversation | null): ActiveBranchNode[] {
  if (!conv) return [];
  const allMessages = Object.values(conv.messages);
  const byParent = new Map<string, StoredMessage[]>();

  for (const msg of allMessages) {
    const key = msg.parentId ?? ROOT_PARENT_KEY;
    const list = byParent.get(key) ?? [];
    list.push(msg);
    byParent.set(key, list);
  }

  for (const list of byParent.values()) {
    list.sort((a, b) => a.createdAt - b.createdAt);
  }

  const branch: ActiveBranchNode[] = [];
  const visited = new Set<string>();
  let parentKey = ROOT_PARENT_KEY;

  while (true) {
    const siblings = byParent.get(parentKey);
    if (!siblings || siblings.length === 0) break;

    const selectedId = conv.selectedChildByParent[parentKey];
    let idx = selectedId ? siblings.findIndex((s) => s.id === selectedId) : siblings.length - 1;
    if (idx === -1) idx = siblings.length - 1;

    const chosen = siblings[idx]!;
    if (visited.has(chosen.id)) break;
    visited.add(chosen.id);

    const compareSiblings = chosen.compareGroupId
      ? siblings.filter((s) => s.compareGroupId === chosen.compareGroupId)
      : undefined;

    branch.push({
      message: chosen,
      siblings,
      siblingIndex: idx,
      compareSiblings:
        compareSiblings && compareSiblings.length > 1 ? compareSiblings : undefined,
    });

    parentKey = chosen.id;
  }

  return branch;
}

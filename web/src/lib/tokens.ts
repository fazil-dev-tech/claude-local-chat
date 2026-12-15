import type { ActiveBranchNode, MessageAttachment } from '../types/chat';

export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export function estimateAttachmentsTokens(attachments: MessageAttachment[]): number {
  let total = 0;
  for (const att of attachments) {
    if (att.kind === 'image') {
      const len = att.dataBase64?.length ?? 200_000;
      total += Math.max(256, Math.min(1600, Math.ceil(len / 512)));
    } else if (att.extractedText) {
      total += estimateTextTokens(att.extractedText) + 12;
    }
  }
  return total;
}

export function estimateBranchTokens(
  branch: ActiveBranchNode[],
  systemPrompt: string,
  draft: string,
  draftAttachments: MessageAttachment[],
): number {
  let total = estimateTextTokens(systemPrompt) + 32;
  for (const node of branch) {
    total += 4 + estimateTextTokens(node.message.text);
    if (node.message.attachments?.length) {
      total += estimateAttachmentsTokens(node.message.attachments);
    }
  }
  if (draft.trim()) {
    total += 4 + estimateTextTokens(draft);
  }
  if (draftAttachments.length > 0) {
    total += estimateAttachmentsTokens(draftAttachments);
  }
  return total;
}

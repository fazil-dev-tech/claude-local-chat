import type { ChatMessage } from '../providers/types.js';

export interface Tokenizer {
  countTextTokens(text: string): number;
  countImageTokens(mimeType: string, base64Length: number): number;
}

export const defaultCharTokenizer: Tokenizer = {
  countTextTokens(text: string): number {
    if (!text) return 0;
    return Math.ceil(text.length / 4);
  },
  countImageTokens(_mimeType: string, base64Length: number): number {
    // Conservative token estimate for vision images (roughly ~750-1200 tokens depending on size)
    return Math.max(256, Math.min(1600, Math.ceil(base64Length / 512)));
  },
};

export function countMessageTokens(
  message: ChatMessage,
  tokenizer: Tokenizer = defaultCharTokenizer,
): number {
  let total = 4; // Role & framing overhead
  for (const part of message.content) {
    if (part.type === 'text') {
      total += tokenizer.countTextTokens(part.text);
    } else {
      total += tokenizer.countImageTokens(part.mimeType, part.dataBase64.length);
    }
  }
  return total;
}

export function countConversationTokens(
  messages: ChatMessage[],
  systemPrompt: string,
  tokenizer: Tokenizer = defaultCharTokenizer,
): number {
  let total = systemPrompt ? tokenizer.countTextTokens(systemPrompt) + 4 : 0;
  for (const msg of messages) {
    total += countMessageTokens(msg, tokenizer);
  }
  return total;
}

import type { ChatMessage, ContentPart } from '../providers/types.js';

export function cleanText(input: string): string {
  return input.replace(/\0/g, '').normalize('NFC').trim();
}

function mergeContentParts(a: ContentPart[], b: ContentPart[]): ContentPart[] {
  const combined = [...a];
  for (const part of b) {
    const last = combined[combined.length - 1];
    if (part.type === 'text' && last?.type === 'text') {
      combined[combined.length - 1] = {
        type: 'text',
        text: `${last.text}\n\n${part.text}`,
      };
    } else {
      combined.push(part);
    }
  }
  return combined;
}

export interface NormalizedResult {
  messages: ChatMessage[];
  extractedSystemParts: string[];
}

/**
 * Normalizes incoming messages:
 * - strips null bytes, applies Unicode NFC, trims text parts
 * - drops empty text parts and empty messages
 * - moves inline system messages to extractedSystemParts
 * - drops trailing empty assistant messages
 * - merges consecutive same-role messages when vendor requires strict alternation
 */
export function normalizeMessages(
  rawMessages: ChatMessage[],
  options: { requiresStrictAlternation?: boolean } = {},
): NormalizedResult {
  const extractedSystemParts: string[] = [];
  const cleaned: ChatMessage[] = [];

  for (const msg of rawMessages) {
    const normalizedParts: ContentPart[] = [];
    for (const part of msg.content) {
      if (part.type === 'text') {
        const cleanedText = cleanText(part.text);
        if (cleanedText.length > 0) {
          normalizedParts.push({ type: 'text', text: cleanedText });
        }
      } else {
        // Strip potential data URL prefix if accidentally sent, keeping pure base64
        const base64Clean = part.dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
        if (base64Clean.length > 0) {
          normalizedParts.push({
            type: 'image',
            mimeType: part.mimeType,
            dataBase64: base64Clean,
          });
        }
      }
    }

    if (normalizedParts.length === 0) {
      continue;
    }

    if (msg.role === 'system') {
      const sysText = normalizedParts
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join('\n\n');
      if (sysText) {
        extractedSystemParts.push(sysText);
      }
      continue;
    }

    cleaned.push({
      role: msg.role,
      content: normalizedParts,
    });
  }

  // Drop trailing empty assistant messages (or assistant messages with only blank text)
  while (cleaned.length > 0) {
    const last = cleaned[cleaned.length - 1];
    if (!last || last.role !== 'assistant') break;
    const hasContent = last.content.some(
      (p) => p.type === 'image' || (p.type === 'text' && p.text.trim().length > 0),
    );
    if (!hasContent) {
      cleaned.pop();
    } else {
      break;
    }
  }

  if (!options.requiresStrictAlternation) {
    return { messages: cleaned, extractedSystemParts };
  }

  const alternating: ChatMessage[] = [];
  for (const msg of cleaned) {
    const prev = alternating[alternating.length - 1];
    if (prev && prev.role === msg.role) {
      prev.content = mergeContentParts(prev.content, msg.content);
    } else {
      alternating.push({ role: msg.role, content: [...msg.content] });
    }
  }

  // Strict-alternation APIs (like Anthropic) expect conversation to start with 'user'
  while (alternating.length > 1 && alternating[0]?.role === 'assistant') {
    alternating.shift();
  }

  return { messages: alternating, extractedSystemParts };
}

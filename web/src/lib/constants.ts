import type { AppSettings } from '../types/chat';

export const DEFAULT_SYSTEM_PROMPT =
  'You are a helpful, honest, thoughtful assistant. Answer directly and accurately. ' +
  'Use markdown only when it aids readability; prefer prose for conversation and ' +
  'lists/tables for structured content. Put code in fenced blocks with a language tag. ' +
  'If a request is ambiguous, make a reasonable assumption and state it, or ask one ' +
  'short clarifying question. If you are unsure or lack information, say so rather ' +
  'than inventing facts. Decline clearly and briefly when a request is unsafe, and ' +
  "offer safe alternatives. Match the user's language. Be concise by default and " +
  'thorough when asked.';

export const DEFAULT_SETTINGS: AppSettings = {
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  temperature: 0.7,
  maxTokens: 4096,
  theme: 'system',
};

export const ROOT_PARENT_KEY = '__root__';
export const MAX_TEXT_CHARS = 100_000;

export const STARTER_PROMPTS = [
  {
    title: 'Explain a tricky concept',
    prompt: 'Explain how HTTP Server-Sent Events differ from WebSockets and when to prefer each.',
  },
  {
    title: 'Write clean TypeScript',
    prompt: 'Write a small TypeScript utility for an exponential backoff retry loop with AbortSignal support.',
  },
  {
    title: 'Compare architectures',
    prompt: 'Create a comparison table between IndexedDB and localStorage for local-first web apps.',
  },
  {
    title: 'Preview an HTML artifact',
    prompt: 'Create a compact interactive HTML artifact card demonstrating a clean Pomodoro focus timer.',
  },
];

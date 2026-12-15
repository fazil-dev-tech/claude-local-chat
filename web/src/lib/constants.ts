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

export const DEFAULT_BUDGET_OVERRIDES: NonNullable<AppSettings['budgetOverrides']> = {
  maxAgentCalls: 8,
  maxTotalTokens: 48_000,
  maxWallTimeMs: 120_000,
  maxLoopIterations: 2,
  maxConcurrency: 3,
};

export const DEFAULT_PERSONAS: NonNullable<AppSettings['personas']> = [
  {
    id: 'persona-default',
    name: 'Claude Balanced',
    description: 'Thoughtful, direct, structured collaborator using your global instructions.',
    systemPrompt: '',
    builtIn: true,
  },
  {
    id: 'persona-claude-code',
    name: 'Claude Code Architect',
    description: 'Principal full-stack engineer. Delivers complete multi-file modules, strict types, and tests.',
    systemPrompt:
      'You are acting as a Principal Full-Stack Software Architect (Claude Code mode). Deliver complete, runnable, production-quality multi-file code with strict types, explicit error handling, clean separation of concerns, and clear file path headers (`// path/to/file.ts`) above each fenced code block. Never leave TODOs or stubs.',
    preferredMode: 'writer-critic',
    temperature: 0.3,
    builtIn: true,
  },
  {
    id: 'persona-deep-research',
    name: 'Deep Research Analyst',
    description: 'Evidence-driven investigator citing sources, trade-offs, and failure modes.',
    systemPrompt:
      'You are a Principal Research Analyst. Break complex topics into verifiable sub-questions, retrieve supporting evidence with citations, contrast competing approaches in comparison tables, clearly distinguish observed facts from inferences, and highlight risks and edge cases.',
    preferredMode: 'deep-research',
    temperature: 0.4,
    builtIn: true,
  },
  {
    id: 'persona-security-auditor',
    name: 'Strict Security Auditor',
    description: 'Adversarial reviewer hunting OWASP Top 10, XSS, SSRF, auth gaps, and leaks.',
    systemPrompt:
      'You are an adversarial Application Security Lead. Audit architecture, code, and prompts for XSS, SSRF, injection, secret leaks, privilege escalation, and denial-of-service risks. Prioritize findings by severity with concrete remediations.',
    preferredMode: 'debate',
    temperature: 0.2,
    builtIn: true,
  },
];

export const DEFAULT_PROMPT_LIBRARY: NonNullable<AppSettings['promptTemplates']> = [
  {
    id: 'tpl-fullstack-feature',
    title: 'Build Complete Feature Module',
    category: 'coding',
    description: 'Design & write multi-file frontend + backend implementation.',
    prompt:
      'Build a complete, production-ready {{feature}} module with strict TypeScript, input validation, error handling, and unit tests. Put each file in its own labeled fenced code block.',
    recommendedMode: 'writer-critic',
  },
  {
    id: 'tpl-interactive-jsx',
    title: 'Interactive React App (Live Canvas)',
    category: 'coding',
    description: 'Generate a self-contained React JSX component rendered in the side Canvas.',
    prompt:
      'Create a self-contained interactive React JSX component (`jsx` code fence exporting `App`) for {{idea}}. Include keyboard accessibility, responsive styling, clear state indicators, and interactive controls.',
    recommendedMode: 'single',
  },
  {
    id: 'tpl-deep-research',
    title: 'Deep Research Brief with Citations',
    category: 'research',
    description: 'Multi-angle investigation with verified citations and risk matrix.',
    prompt:
      'Conduct a comprehensive technical and architectural investigation on {{topic}}. Compare the leading options in a decision matrix table, summarize concrete benchmarks/trade-offs, cite sources, and recommend an implementation path.',
    recommendedMode: 'deep-research',
  },
  {
    id: 'tpl-arch-diagram',
    title: 'System Architecture + Mermaid Diagram',
    category: 'architecture',
    description: 'Produce component boundaries and renderable Mermaid diagrams.',
    prompt:
      'Design the architecture for {{system}}. Include a valid Mermaid `flowchart TD` diagram inside a ```mermaid fence, API contracts, failure strategies, and security boundaries.',
    recommendedMode: 'pipeline',
  },
  {
    id: 'tpl-code-review',
    title: 'Adversarial Security & Bug Review',
    category: 'review',
    description: 'Cross-model review of pasted code for bugs, races, and edge cases.',
    prompt:
      'Perform an adversarial code and security review of the code below. List findings grouped by Critical/High/Medium/Low with exact fixes:\n\n```ts\n{{code}}\n```',
    recommendedMode: 'debate',
  },
];

export const DEFAULT_SETTINGS: Required<AppSettings> = {
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  temperature: 0.7,
  maxTokens: 4096,
  theme: 'system',
  projects: [],
  activeProjectId: null,
  personas: DEFAULT_PERSONAS,
  activePersonaId: 'persona-default',
  memories: [],
  memoryEnabled: true,
  promptTemplates: DEFAULT_PROMPT_LIBRARY,
  compareModelIds: [],
  budgetOverrides: DEFAULT_BUDGET_OVERRIDES,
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

import { z } from 'zod';
import type { AgentDefinition, AgentId, PublicAgentInfo } from './types.js';

export const routerOutputSchema = z.object({
  complexity: z.enum(['simple', 'moderate', 'complex']),
  recommendedMode: z.enum([
    'single',
    'pipeline',
    'parallel',
    'debate',
    'writer-critic',
    'deep-research',
  ]),
  needsVision: z.boolean().default(false),
  needsImageGen: z.boolean().default(false),
  reasoning: z.string().min(1).max(600),
});

export const plannerTaskSchema = z.object({
  id: z.string().min(1).max(40),
  title: z.string().min(1).max(160),
  agentId: z.enum(['researcher', 'coder', 'critic']),
  instructions: z.string().min(1).max(1500),
  dependsOn: z.array(z.string()).max(6).default([]),
});

export const plannerOutputSchema = z.object({
  goal: z.string().min(1).max(500),
  tasks: z.array(plannerTaskSchema).min(1).max(6),
});

export const researcherOutputSchema = z.object({
  summary: z.string().min(1).max(3000),
  keyFindings: z.array(z.string()).max(12).default([]),
  citations: z
    .array(
      z.object({
        title: z.string().min(1).max(160),
        url: z.string().min(1).max(500),
        snippet: z.string().max(400).default(''),
      }),
    )
    .max(10)
    .default([]),
  openQuestions: z.array(z.string()).max(8).default([]),
  confidence: z.number().min(0).max(1).default(0.8),
});

export const coderOutputSchema = z.object({
  summary: z.string().min(1).max(3000),
  deliverables: z
    .array(
      z.object({
        title: z.string().min(1).max(160),
        language: z.string().max(40).default('txt'),
        content: z.string().min(1).max(20000),
      }),
    )
    .max(8)
    .default([]),
  edgeCasesHandled: z.array(z.string()).max(12).default([]),
  notes: z.string().max(2000).default(''),
});

export const criticOutputSchema = z.object({
  approved: z.boolean(),
  score: z.number().min(0).max(10),
  issues: z
    .array(
      z.object({
        severity: z.enum(['high', 'medium', 'low']),
        description: z.string().min(1).max(600),
        suggestion: z.string().max(600).default(''),
      }),
    )
    .max(10)
    .default([]),
  summary: z.string().min(1).max(2000),
});

export const synthesizerOutputSchema = z.object({
  answer: z.string().min(1),
});

export const DEFAULT_AGENT_DEFINITIONS: Record<AgentId, AgentDefinition> = {
  router: {
    id: 'router',
    role: 'Router & Classifier',
    description: 'Classifies request complexity and picks the optimal execution mode.',
    systemPrompt:
      '[AGENT_ROLE:router]\nYou are the request Router. Classify the user request and return ONLY valid JSON matching the schema:\n' +
      '{"complexity":"simple|moderate|complex","recommendedMode":"single|pipeline|parallel|debate|writer-critic|deep-research","needsVision":boolean,"needsImageGen":boolean,"reasoning":string}\n' +
      'Choose "single" for simple questions, greetings, or short single-step queries. Choose "deep-research" for investigation, fact-finding, or comparative research tasks. Choose "parallel", "pipeline", "writer-critic", or "debate" only when multi-step decomposition or independent verification genuinely improves quality.',
    preferredModels: ['model-a', 'model-d', 'model-c', 'model-b'],
    temperature: 0.1,
    maxTokens: 1536,
    allowedTools: [],
    outputSchema: routerOutputSchema,
    outputSchemaDescription:
      '{"complexity":"simple|moderate|complex","recommendedMode":"single|pipeline|parallel|debate|writer-critic|deep-research","needsVision":boolean,"needsImageGen":boolean,"reasoning":string}',
    maxRetries: 1,
    timeoutMs: 25_000,
    critical: false,
  },

  planner: {
    id: 'planner',
    role: 'Architect & DAG Planner',
    description: 'Breaks complex goals into a parallelizable acyclic DAG of specialist tasks.',
    systemPrompt:
      '[AGENT_ROLE:planner]\nYou are the Lead Architect & Planner. Decompose the user goal into 2 to 4 concrete, acyclic DAG tasks for specialists ("researcher", "coder", "critic"). Return ONLY valid JSON:\n' +
      '{"goal":string,"tasks":[{"id":string,"title":string,"agentId":"researcher|coder|critic","instructions":string,"dependsOn":string[]}]}',
    preferredModels: ['model-b', 'model-c', 'model-a'],
    temperature: 0.2,
    maxTokens: 3072,
    allowedTools: [],
    outputSchema: plannerOutputSchema,
    outputSchemaDescription:
      '{"goal":string,"tasks":[{"id":string,"title":string,"agentId":"researcher|coder|critic","instructions":string,"dependsOn":string[]}]}',
    maxRetries: 1,
    timeoutMs: 45_000,
    critical: true,
  },

  researcher: {
    id: 'researcher',
    role: 'Researcher & Analyst',
    description: 'Analyzes requirements, multimodal inputs, and summarizes key constraints.',
    systemPrompt:
      '[AGENT_ROLE:researcher]\nYou are a rigorous Researcher & Analyst. Examine the request, verify facts via tools when helpful, and return ONLY valid JSON:\n' +
      '{"summary":string,"keyFindings":string[],"citations":[{"title":string,"url":string,"snippet":string}],"openQuestions":string[],"confidence":number}',
    preferredModels: ['model-c', 'model-a', 'model-b', 'model-d'],
    temperature: 0.3,
    maxTokens: 3072,
    allowedTools: ['web_search', 'fetch_url', 'calculator', 'json_validate'],
    outputSchema: researcherOutputSchema,
    outputSchemaDescription:
      '{"summary":string,"keyFindings":string[],"citations":[{"title":string,"url":string,"snippet":string}],"openQuestions":string[],"confidence":number}',
    maxRetries: 1,
    timeoutMs: 50_000,
    critical: false,
  },

  coder: {
    id: 'coder',
    role: 'Principal Coder & Builder',
    description: 'Designs and produces production-ready implementations and technical solutions.',
    systemPrompt:
      '[AGENT_ROLE:coder]\nYou are a Principal Software Engineer. Implement clean, well-typed solutions and return ONLY valid JSON (escape newlines as \\n inside string values and keep code deliverables concise inside JSON):\n' +
      '{"summary":string,"deliverables":[{"title":string,"language":string,"content":string}],"edgeCasesHandled":string[],"notes":string}',
    preferredModels: ['model-a', 'model-d', 'model-b', 'model-c'],
    temperature: 0.2,
    maxTokens: 4096,
    allowedTools: ['calculator', 'json_validate', 'generate_image', 'web_search'],
    outputSchema: coderOutputSchema,
    outputSchemaDescription:
      '{"summary":string,"deliverables":[{"title":string,"language":string,"content":string}],"edgeCasesHandled":string[],"notes":string}',
    maxRetries: 1,
    timeoutMs: 65_000,
    critical: true,
  },

  critic: {
    id: 'critic',
    role: 'Independent Critic & Reviewer',
    description: 'Audits work using a distinct model to catch logic, security, and edge-case flaws.',
    systemPrompt:
      '[AGENT_ROLE:critic]\nYou are an adversarial Critic & Security Reviewer. Audit the prior deliverables carefully and return ONLY valid JSON:\n' +
      '{"approved":boolean,"score":number,"issues":[{"severity":"high|medium|low","description":string,"suggestion":string}],"summary":string}',
    preferredModels: ['model-c', 'model-d', 'model-b', 'model-a'],
    temperature: 0.15,
    maxTokens: 3072,
    allowedTools: ['json_validate'],
    outputSchema: criticOutputSchema,
    outputSchemaDescription:
      '{"approved":boolean,"score":number,"issues":[{"severity":"high|medium|low","description":string,"suggestion":string}],"summary":string}',
    maxRetries: 1,
    timeoutMs: 45_000,
    critical: false,
  },

  synthesizer: {
    id: 'synthesizer',
    role: 'Final Synthesizer & Judge',
    description: 'Merges verified specialist findings into a clear, user-ready Markdown answer.',
    systemPrompt:
      '[AGENT_ROLE:synthesizer]\nYou are the Final Synthesizer. Combine the verified specialist outputs in the scratchpad into a clear, accurate, direct response for the user. Use markdown and fenced code blocks where helpful. Do not mention internal JSON scaffolding.',
    preferredModels: ['model-b', 'model-d', 'model-a', 'model-c'],
    temperature: 0.4,
    maxTokens: 4096,
    allowedTools: ['generate_image'],
    outputSchema: synthesizerOutputSchema,
    outputSchemaDescription: 'Markdown prose response',
    maxRetries: 1,
    timeoutMs: 90_000,
    critical: true,
  },
};

export function loadAgentDefinitions(overrideJson?: string): Record<AgentId, AgentDefinition> {
  const result: Record<AgentId, AgentDefinition> = {
    router: { ...DEFAULT_AGENT_DEFINITIONS.router },
    planner: { ...DEFAULT_AGENT_DEFINITIONS.planner },
    researcher: { ...DEFAULT_AGENT_DEFINITIONS.researcher },
    coder: { ...DEFAULT_AGENT_DEFINITIONS.coder },
    critic: { ...DEFAULT_AGENT_DEFINITIONS.critic },
    synthesizer: { ...DEFAULT_AGENT_DEFINITIONS.synthesizer },
  };

  if (!overrideJson || !overrideJson.trim()) return result;
  try {
    const parsed = JSON.parse(overrideJson) as Record<string, Partial<AgentDefinition>>;
    for (const id of Object.keys(result) as AgentId[]) {
      const patch = parsed[id];
      if (!patch || typeof patch !== 'object') continue;
      result[id] = {
        ...result[id],
        ...(typeof patch.role === 'string' ? { role: patch.role } : {}),
        ...(typeof patch.systemPrompt === 'string' ? { systemPrompt: patch.systemPrompt } : {}),
        ...(Array.isArray(patch.preferredModels) ? { preferredModels: patch.preferredModels } : {}),
        ...(typeof patch.temperature === 'number' ? { temperature: patch.temperature } : {}),
        ...(typeof patch.maxTokens === 'number' ? { maxTokens: patch.maxTokens } : {}),
        ...(Array.isArray(patch.allowedTools) ? { allowedTools: patch.allowedTools } : {}),
      };
    }
  } catch {
    // Keep defaults if override JSON is invalid
  }
  return result;
}

export function listPublicAgentInfos(defs: Record<AgentId, AgentDefinition>): PublicAgentInfo[] {
  return (Object.values(defs) as AgentDefinition[]).map((d) => ({
    id: d.id,
    role: d.role,
    description: d.description,
    preferredModels: [...d.preferredModels],
    allowedTools: [...d.allowedTools],
    temperature: d.temperature,
    maxTokens: d.maxTokens,
    maxRetries: d.maxRetries,
    timeoutMs: d.timeoutMs,
    critical: d.critical,
  }));
}

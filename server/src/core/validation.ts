import { z } from 'zod';

export const MAX_MESSAGES = 200;
export const MAX_TEXT_PART_CHARS = 100_000;
export const MAX_SYSTEM_CHARS = 100_000;
export const MAX_IMAGE_BASE64_CHARS = 14_000_000; // ~10MB binary decoded

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;

const textPartSchema = z.object({
  type: z.literal('text'),
  text: z
    .string()
    .max(
      MAX_TEXT_PART_CHARS,
      `Text part exceeds maximum length of ${MAX_TEXT_PART_CHARS.toLocaleString()} characters.`,
    ),
});

const imagePartSchema = z.object({
  type: z.literal('image'),
  mimeType: z.enum(ALLOWED_IMAGE_MIME_TYPES, {
    error: 'Unsupported image format. Allowed formats: PNG, JPEG, WebP, GIF.',
  }),
  dataBase64: z
    .string()
    .min(1, 'Image base64 payload cannot be empty.')
    .max(MAX_IMAGE_BASE64_CHARS, 'Image attachment exceeds maximum allowed size.'),
});

const contentPartSchema = z.discriminatedUnion('type', [textPartSchema, imagePartSchema]);

const chatMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.array(contentPartSchema).min(1, 'Message must include at least one content part.'),
});

export const depthSchema = z.enum(['fast', 'balanced', 'deep']);

export const orchestrationModeSchema = z.enum([
  'single',
  'auto',
  'pipeline',
  'parallel',
  'debate',
  'writer-critic',
  'deep-research',
]);

export const budgetOverrideSchema = z.object({
  maxAgentCalls: z.number().int().min(1).max(20).optional(),
  maxTotalTokens: z.number().int().min(500).max(1_000_000).optional(),
  maxWallTimeMs: z.number().int().min(2000).max(600_000).optional(),
  maxLoopIterations: z.number().int().min(1).max(5).optional(),
  maxConcurrency: z.number().int().min(1).max(8).optional(),
});

export const chatRequestSchema = z.object({
  modelId: z.string().trim().min(1, 'modelId is required.').max(128),
  mode: orchestrationModeSchema.optional().default('single'),
  depth: depthSchema.optional().default('balanced'),
  budget: budgetOverrideSchema.optional(),
  messages: z
    .array(chatMessageSchema)
    .min(1, 'At least one message is required.')
    .max(MAX_MESSAGES, `Maximum of ${MAX_MESSAGES} messages per request exceeded.`),
  system: z
    .string()
    .max(MAX_SYSTEM_CHARS, `System prompt exceeds ${MAX_SYSTEM_CHARS.toLocaleString()} characters.`)
    .optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(1).max(200_000).optional(),
});

export type ValidatedChatRequest = z.infer<typeof chatRequestSchema>;

export const titleRequestSchema = z.object({
  userText: z.string().trim().min(1, 'userText is required.').max(20_000),
  assistantText: z.string().max(20_000).optional(),
  preferredModelId: z.string().trim().max(128).optional(),
});

export type ValidatedTitleRequest = z.infer<typeof titleRequestSchema>;

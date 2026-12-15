import type { z } from 'zod';

/**
 * Extracts a JSON object/array string from LLM output that may include markdown fences
 * or surrounding explanatory prose.
 */
export function extractJsonCandidate(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?[ \t]*\r?\n([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }

  return trimmed;
}

export function validateAgainstSchema<T>(
  rawText: string,
  schema: z.ZodType<T>,
): { ok: true; data: T } | { ok: false; errorSummary: string } {
  const candidate = extractJsonCandidate(rawText);
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(candidate);
  } catch (err) {
    return {
      ok: false,
      errorSummary: `Invalid JSON syntax: ${err instanceof Error ? err.message : 'parse failed'}`,
    };
  }

  const result = schema.safeParse(parsedJson);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)
      .join('; ');
    return {
      ok: false,
      errorSummary: `Schema validation failed: ${issues}`,
    };
  }

  return { ok: true, data: result.data };
}

export async function validateWithSingleRepair<T>(options: {
  initialText: string;
  schema: z.ZodType<T>;
  schemaDescription: string;
  attemptRepair: (repairPrompt: string) => Promise<string | null>;
}): Promise<
  | { ok: true; data: T; repaired: boolean; finalRawText: string }
  | { ok: false; errorSummary: string; repairedAttempted: boolean }
> {
  const first = validateAgainstSchema(options.initialText, options.schema);
  if (first.ok) {
    return {
      ok: true,
      data: first.data,
      repaired: false,
      finalRawText: options.initialText,
    };
  }

  // One repair retry only — prevents infinite repair loops
  const repairPrompt =
    `Your previous output did not match the required JSON schema.\n` +
    `Validation errors: ${first.errorSummary}\n` +
    `Required JSON format: ${options.schemaDescription}\n\n` +
    `Previous output:\n${options.initialText.slice(0, 3000)}\n\n` +
    `Return ONLY corrected valid JSON matching the schema.`;

  const repairedText = await options.attemptRepair(repairPrompt);
  if (!repairedText) {
    return {
      ok: false,
      errorSummary: first.errorSummary,
      repairedAttempted: true,
    };
  }

  const second = validateAgainstSchema(repairedText, options.schema);
  if (second.ok) {
    return {
      ok: true,
      data: second.data,
      repaired: true,
      finalRawText: repairedText,
    };
  }

  return {
    ok: false,
    errorSummary: second.errorSummary,
    repairedAttempted: true,
  };
}

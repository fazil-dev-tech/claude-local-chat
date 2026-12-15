import { redactSecrets } from '../logger.js';
import type { KeyHealthRegistry } from './keyRegistry.js';
import type { AgentDefinition, AgentToolName } from './types.js';

export interface ToolExecutionContext {
  mockMode: boolean;
  keyRegistry: KeyHealthRegistry;
  signal: AbortSignal;
}

export interface ToolCallInput {
  name: AgentToolName;
  args: Record<string, unknown>;
}

export interface ToolExecutionResult {
  ok: boolean;
  output: string;
  artifactMarkdown?: string;
  error?: string;
}

/**
 * Safe recursive-descent arithmetic evaluator (zero eval / Function usage).
 */
export function evaluateSafeMath(expr: string): number {
  const cleaned = expr.replace(/\s+/g, '');
  if (!cleaned || cleaned.length > 200) {
    throw new Error('Expression must be between 1 and 200 characters.');
  }
  if (!/^[0-9+\-*/().%]+$/.test(cleaned)) {
    throw new Error('Expression contains unsupported characters.');
  }

  let pos = 0;

  const parseExpression = (): number => {
    let val = parseTerm();
    while (pos < cleaned.length && (cleaned[pos] === '+' || cleaned[pos] === '-')) {
      const op = cleaned[pos++];
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  };

  const parseTerm = (): number => {
    let val = parseFactor();
    while (
      pos < cleaned.length &&
      (cleaned[pos] === '*' || cleaned[pos] === '/' || cleaned[pos] === '%')
    ) {
      const op = cleaned[pos++];
      const rhs = parseFactor();
      if ((op === '/' || op === '%') && rhs === 0) {
        throw new Error('Division by zero');
      }
      val = op === '*' ? val * rhs : op === '/' ? val / rhs : val % rhs;
    }
    return val;
  };

  const parseFactor = (): number => {
    if (cleaned[pos] === '-') {
      pos++;
      return -parseFactor();
    }
    if (cleaned[pos] === '+') {
      pos++;
      return parseFactor();
    }
    if (cleaned[pos] === '(') {
      pos++;
      const inner = parseExpression();
      if (cleaned[pos] !== ')') throw new Error('Unmatched parenthesis');
      pos++;
      return inner;
    }
    const start = pos;
    while (pos < cleaned.length && /[0-9.]/.test(cleaned[pos]!)) {
      pos++;
    }
    if (start === pos) throw new Error('Expected number');
    const num = Number(cleaned.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error('Invalid number');
    return num;
  };

  const result = parseExpression();
  if (pos !== cleaned.length) {
    throw new Error('Unexpected trailing characters');
  }
  return result;
}

async function runImageGenTool(
  prompt: string,
  ctx: ToolExecutionContext,
): Promise<ToolExecutionResult> {
  const safePrompt = prompt.trim().slice(0, 500);
  if (!safePrompt) {
    return { ok: false, output: '', error: 'Image prompt cannot be empty.' };
  }

  if (ctx.mockMode) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 180" width="360" height="180"><rect width="360" height="180" rx="14" fill="#faf5ef" stroke="#c96442" stroke-width="2"/><text x="180" y="95" text-anchor="middle" fill="#1a1917" font-family="sans-serif" font-size="13">Mock Image: ${safePrompt.replace(/[<>&"]/g, '').slice(0, 42)}</text></svg>`;
    const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
    return {
      ok: true,
      output: `Generated mock image for prompt "${safePrompt}".`,
      artifactMarkdown: `![Generated Image](${dataUrl})`,
    };
  }

  const target = ctx.keyRegistry.acquireImageGenTarget();
  if (!target) {
    return { ok: false, output: '', error: 'No healthy image generation keys configured.' };
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  ctx.signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 45_000);

  try {
    const body =
      target.config.id === 'flux-dev'
        ? {
            prompt: safePrompt,
            mode: 'base',
            cfg_scale: 5,
            width: 1024,
            height: 1024,
            seed: 0,
            steps: 25,
          }
        : {
            prompt: safePrompt,
            width: 1024,
            height: 1024,
            steps: 25,
          };

    const res = await fetch(target.config.baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${target.keyEntry.secret}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const code = res.status === 401 || res.status === 403 ? 'AUTH' : res.status === 429 ? 'RATE_LIMIT' : 'UPSTREAM_5XX';
      ctx.keyRegistry.recordFailure(target.keyEntry.keyId, code);
      return {
        ok: false,
        output: '',
        error: `Image generation failed (${res.status}) on ${target.config.displayName}.`,
      };
    }

    const data = (await res.json()) as Record<string, unknown>;
    ctx.keyRegistry.recordSuccess(target.keyEntry.keyId);

    const artifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
    const b64 =
      (artifacts[0] as Record<string, unknown> | undefined)?.base64 ??
      (typeof data.image === 'string' ? data.image : undefined);

    if (typeof b64 === 'string' && b64.length > 0) {
      const cleanB64 = b64.replace(/^data:image\/[^;]+;base64,/, '');
      const md = `![Generated by ${target.config.displayName}](data:image/png;base64,${cleanB64})`;
      return {
        ok: true,
        output: `Generated image using ${target.config.displayName}.`,
        artifactMarkdown: md,
      };
    }

    return { ok: true, output: `Image API responded from ${target.config.displayName}.` };
  } catch (err) {
    ctx.keyRegistry.recordFailure(target.keyEntry.keyId, 'NETWORK');
    return {
      ok: false,
      output: '',
      error: redactSecrets(err instanceof Error ? err.message : 'Image generation network error'),
    };
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener('abort', onAbort);
  }
}

export async function executeAllowlistedTool(
  agent: AgentDefinition,
  call: ToolCallInput,
  ctx: ToolExecutionContext,
): Promise<ToolExecutionResult> {
  if (!agent.allowedTools.includes(call.name)) {
    return {
      ok: false,
      output: '',
      error: `TOOL_DENIED: Agent "${agent.id}" is not permitted to invoke tool "${call.name}".`,
    };
  }

  switch (call.name) {
    case 'calculator': {
      const expr = typeof call.args.expression === 'string' ? call.args.expression : '';
      try {
        const value = evaluateSafeMath(expr);
        return { ok: true, output: `${expr} = ${value}` };
      } catch (err) {
        return {
          ok: false,
          output: '',
          error: err instanceof Error ? err.message : 'Invalid math expression',
        };
      }
    }

    case 'json_validate': {
      const raw = typeof call.args.json === 'string' ? call.args.json : '';
      try {
        const parsed = JSON.parse(raw);
        return { ok: true, output: JSON.stringify(parsed, null, 2) };
      } catch (err) {
        return {
          ok: false,
          output: '',
          error: err instanceof Error ? err.message : 'Invalid JSON',
        };
      }
    }

    case 'generate_image': {
      const prompt = typeof call.args.prompt === 'string' ? call.args.prompt : '';
      return runImageGenTool(prompt, ctx);
    }
  }
}

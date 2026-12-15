import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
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

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
  const [a = 0, b = 0] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return a >= 224;
}

function isPrivateIpAddress(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^::ffff:/, '');
  const version = isIP(normalized);
  if (version === 4) return isPrivateIpv4(normalized);
  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true;
    }
    return false;
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// and https:// URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are blocked.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata.google.internal' ||
    host === '169.254.169.254'
  ) {
    throw new Error('SSRF_BLOCKED: Private or local hostnames are blocked.');
  }

  if (isIP(host)) {
    if (isPrivateIpAddress(host)) {
      throw new Error('SSRF_BLOCKED: Private IP addresses are blocked.');
    }
    return parsed;
  }

  const resolved = await lookup(host, { all: true });
  if (resolved.length === 0 || resolved.some((entry) => isPrivateIpAddress(entry.address))) {
    throw new Error('SSRF_BLOCKED: Target resolved to a non-public IP address.');
  }
  return parsed;
}

function stripHtmlToText(html: string): { title: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = (titleMatch?.[1] ?? '').replace(/\s+/g, ' ').trim();
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { title, text: stripped.slice(0, 10_000) };
}

async function runWebSearchTool(
  query: string,
  ctx: ToolExecutionContext,
): Promise<ToolExecutionResult> {
  const cleanQuery = query.trim().slice(0, 300);
  if (!cleanQuery) {
    return { ok: false, output: '', error: 'Search query cannot be empty.' };
  }

  if (ctx.mockMode) {
    const items = [
      {
        title: `Architecture & Best Practices for ${cleanQuery.slice(0, 48)}`,
        url: 'https://example.com/research/architecture',
        snippet: `Verified design recommendations, failure handling, and security boundaries for ${cleanQuery}.`,
      },
      {
        title: `Benchmark & Production Reference — ${cleanQuery.slice(0, 48)}`,
        url: 'https://example.com/research/benchmarks',
        snippet: `Comparative metrics and implementation checklist covering edge cases and testing strategies.`,
      },
    ];
    return {
      ok: true,
      output: JSON.stringify({ query: cleanQuery, results: items }, null, 2),
    };
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  ctx.signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 9_000);

  try {
    const results: Array<{ title: string; url: string; snippet: string }> = [];

    const [ddgRes, wikiRes] = await Promise.allSettled([
      fetch(
        `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&skip_disambig=1`,
        { signal: controller.signal },
      ),
      fetch(
        `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&format=json&srlimit=4&utf8=1`,
        { headers: { 'User-Agent': 'ClaudeLocalWorkspace/1.2' }, signal: controller.signal },
      ),
    ]);

    if (ddgRes.status === 'fulfilled' && ddgRes.value.ok) {
      const ddg = (await ddgRes.value.json()) as Record<string, unknown>;
      if (typeof ddg.AbstractText === 'string' && ddg.AbstractText && typeof ddg.AbstractURL === 'string') {
        results.push({
          title: typeof ddg.Heading === 'string' && ddg.Heading ? ddg.Heading : cleanQuery,
          url: ddg.AbstractURL,
          snippet: ddg.AbstractText.slice(0, 400),
        });
      }
      const related = Array.isArray(ddg.RelatedTopics) ? ddg.RelatedTopics : [];
      for (const topic of related.slice(0, 4)) {
        const t = topic as Record<string, unknown>;
        if (typeof t.FirstURL === 'string' && typeof t.Text === 'string') {
          results.push({
            title: t.Text.split(' - ')[0]?.slice(0, 90) || 'Result',
            url: t.FirstURL,
            snippet: t.Text.slice(0, 320),
          });
        }
      }
    }

    if (wikiRes.status === 'fulfilled' && wikiRes.value.ok) {
      const wiki = (await wikiRes.value.json()) as {
        query?: { search?: Array<{ title?: string; snippet?: string }> };
      };
      for (const item of wiki.query?.search ?? []) {
        if (item.title) {
          const cleanSnippet = (item.snippet ?? '').replace(/<[^>]+>/g, '');
          results.push({
            title: `${item.title} — Wikipedia`,
            url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`,
            snippet: cleanSnippet.slice(0, 320),
          });
        }
      }
    }

    return {
      ok: true,
      output: JSON.stringify({ query: cleanQuery, results: results.slice(0, 6) }, null, 2),
    };
  } catch (err) {
    return {
      ok: false,
      output: '',
      error: redactSecrets(err instanceof Error ? err.message : 'Web search failed'),
    };
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener('abort', onAbort);
  }
}

async function runFetchUrlTool(
  rawUrl: string,
  ctx: ToolExecutionContext,
): Promise<ToolExecutionResult> {
  if (ctx.mockMode) {
    const safeUrl = await assertSafePublicUrl(rawUrl);
    return {
      ok: true,
      output: JSON.stringify(
        {
          url: safeUrl.toString(),
          title: 'Mock Document Title',
          excerpt: `Simulated extracted content from ${safeUrl.hostname}.`,
        },
        null,
        2,
      ),
    };
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  ctx.signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 10_000);

  try {
    let targetUrl = await assertSafePublicUrl(rawUrl);
    let response: Response | null = null;
    for (let hops = 0; hops < 3; hops++) {
      response = await fetch(targetUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          Accept: 'text/html,application/json,text/plain;q=0.9',
          'User-Agent': 'ClaudeLocalWorkspace/1.2',
        },
        signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) break;
        targetUrl = await assertSafePublicUrl(new URL(location, targetUrl).toString());
        continue;
      }
      break;
    }

    if (!response) {
      return { ok: false, output: '', error: 'No response received from target URL.' };
    }
    if (!response.ok) {
      return { ok: false, output: '', error: `Target returned HTTP ${response.status}.` };
    }

    const rawBody = (await response.text()).slice(0, 250_000);
    const contentType = response.headers.get('content-type') || '';
    const extracted = contentType.includes('html')
      ? stripHtmlToText(rawBody)
      : { title: targetUrl.hostname, text: rawBody.slice(0, 10_000) };

    return {
      ok: true,
      output: JSON.stringify(
        {
          url: targetUrl.toString(),
          title: extracted.title,
          excerpt: extracted.text,
        },
        null,
        2,
      ),
    };
  } catch (err) {
    return {
      ok: false,
      output: '',
      error: redactSecrets(err instanceof Error ? err.message : 'Failed to fetch URL'),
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

    case 'web_search': {
      const query = typeof call.args.query === 'string' ? call.args.query : '';
      return runWebSearchTool(query, ctx);
    }

    case 'fetch_url': {
      const url = typeof call.args.url === 'string' ? call.args.url : '';
      return runFetchUrlTool(url, ctx);
    }
  }
}

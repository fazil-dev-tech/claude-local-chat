const SECRET_PATTERNS: RegExp[] = [
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi,
  /(x-api-key["':=\s]+)[A-Za-z0-9._~+/=-]{6,}/gi,
  /(x-goog-api-key["':=\s]+)[A-Za-z0-9._~+/=-]{6,}/gi,
  /(api[_-]?key["':=\s]+)[A-Za-z0-9._~+/=-]{6,}/gi,
  /\bsk-(?:ant-|proj-|svcacct-)?[A-Za-z0-9_-]{10,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
];

let registeredSecrets: string[] = [];

export function setRegisteredSecrets(secrets: string[]): void {
  registeredSecrets = secrets
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);
}

export function redactSecrets(input: string, extraSecrets: string[] = []): string {
  if (!input) return input;
  let output = input;

  const allSecrets = [...registeredSecrets, ...extraSecrets]
    .map((s) => s.trim())
    .filter((s) => s.length >= 4)
    .sort((a, b) => b.length - a.length);

  for (const secret of allSecrets) {
    if (output.includes(secret)) {
      output = output.split(secret).join('[REDACTED]');
    }
  }

  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, (_match, prefix?: string) =>
      prefix ? `${prefix}[REDACTED]` : '[REDACTED]',
    );
  }

  return output;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'debug';

export function log(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>,
): void {
  const timestamp = new Date().toISOString();
  const reqId = typeof meta?.requestId === 'string' ? ` [req:${meta.requestId}]` : '';
  const safeMessage = redactSecrets(message);

  let metaString = '';
  if (meta) {
    const cleanMeta: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(meta)) {
      if (k === 'requestId') continue;
      if (typeof v === 'string') {
        cleanMeta[k] = redactSecrets(v);
      } else if (v instanceof Error) {
        cleanMeta[k] = redactSecrets(v.message);
      } else {
        cleanMeta[k] = v;
      }
    }
    if (Object.keys(cleanMeta).length > 0) {
      metaString = ' ' + redactSecrets(JSON.stringify(cleanMeta));
    }
  }

  const line = `${timestamp} [${level.toUpperCase()}]${reqId} ${safeMessage}${metaString}`;
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

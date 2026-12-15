import type { NextFunction, Request, Response } from 'express';

const LOCALHOST_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function parseHostname(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null;
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith('[')) {
    const endBracket = trimmed.indexOf(']');
    if (endBracket === -1) return null;
    return trimmed.slice(0, endBracket + 1);
  }
  const colonIdx = trimmed.indexOf(':');
  return colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx);
}

function getAllowedOrigins(port: number, isProduction: boolean): Set<string> {
  const ports = isProduction ? [port] : [port, 5173];
  const allowed = new Set<string>();
  for (const p of ports) {
    allowed.add(`http://localhost:${p}`);
    allowed.add(`http://127.0.0.1:${p}`);
    allowed.add(`http://[::1]:${p}`);
  }
  return allowed;
}

const VALID_HOST_RE = /^[a-z0-9.-]+$|^(?:\[[0-9a-f:]+\]|[0-9a-f:]+)$/i;

export function createLocalhostOnlyMiddleware(options: {
  port: number;
  isProduction: boolean;
  isVercel?: boolean;
  allowedHosts?: string[];
}) {
  const allowedOrigins = getAllowedOrigins(options.port, options.isProduction);
  const allowedHostSet = new Set(options.allowedHosts ?? []);

  return function localhostOnly(req: Request, res: Response, next: NextFunction): void {
    const hostname = parseHostname(req.headers.host);
    if (!hostname || !VALID_HOST_RE.test(hostname)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Access denied: invalid Host header rejected.',
        },
      });
      return;
    }

    if (!options.isVercel) {
      if (!LOCALHOST_HOSTNAMES.has(hostname)) {
        res.status(403).json({
          error: {
            code: 'FORBIDDEN',
            message: 'Access denied: non-localhost Host header rejected.',
          },
        });
        return;
      }
    } else if (
      allowedHostSet.size > 0 &&
      !allowedHostSet.has(hostname) &&
      !hostname.endsWith('.vercel.app') &&
      !LOCALHOST_HOSTNAMES.has(hostname)
    ) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Access denied: unrecognized deployment Host rejected.',
        },
      });
      return;
    }

    const secFetchSite = req.headers['sec-fetch-site'];
    if (secFetchSite === 'cross-site') {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Access denied: cross-site requests are blocked.',
        },
      });
      return;
    }

    const origin = req.headers.origin;
    if (typeof origin === 'string' && origin.length > 0) {
      let originAllowed = allowedOrigins.has(origin);
      if (options.isVercel && !originAllowed) {
        try {
          const parsedOrigin = new URL(origin);
          const originHost = parsedOrigin.hostname.toLowerCase();
          originAllowed =
            (parsedOrigin.protocol === 'https:' || LOCALHOST_HOSTNAMES.has(originHost)) &&
            (originHost === hostname || allowedHostSet.has(originHost));
        } catch {
          originAllowed = false;
        }
      }

      if (!originAllowed) {
        res.status(403).json({
          error: {
            code: 'FORBIDDEN',
            message: options.isVercel
              ? 'Access denied: cross-origin request rejected.'
              : 'Access denied: non-localhost Origin rejected.',
          },
        });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Request-Id');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  };
}

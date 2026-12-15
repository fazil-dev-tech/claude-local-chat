import DOMPurify from 'dompurify';

const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

/**
 * Validates and sanitizes markdown/link/image URLs.
 * Blocks javascript:, vbscript:, data:text/html, and malformed schemes.
 */
export function sanitizeUrl(rawUrl: string | undefined | null, allowImageData = false): string {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('#') || (trimmed.startsWith('/') && !trimmed.startsWith('//'))) {
    return trimmed;
  }

  if (allowImageData && SAFE_DATA_IMAGE_RE.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed, 'https://localhost.invalid');
    if (SAFE_URL_PROTOCOLS.has(parsed.protocol)) {
      return trimmed;
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * Strips path separators, HTML metacharacters, and control characters from user/imported filenames.
 */
export function sanitizeFilename(rawName: string | undefined | null): string {
  if (!rawName) return 'attachment';
  const cleaned = rawName
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const safe = cleaned || 'attachment';
  return safe.length > 120 ? safe.slice(0, 120) : safe;
}

/**
 * Sanitizes general HTML fragments using DOMPurify (forbids script/iframe/object/form).
 */
export function sanitizeHtml(rawHtml: string): string {
  return DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'base', 'meta'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur'],
  });
}

/**
 * Sanitizes SVG markup with DOMPurify, stripping scripts and event handlers.
 */
export function sanitizeSvg(rawSvg: string): string {
  return DOMPurify.sanitize(rawSvg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur'],
  });
}

const ARTIFACT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:;";

const ARTIFACT_RUNTIME_SHIM = `<script>
(function () {
  var makeStore = function () {
    var data = Object.create(null);
    return {
      getItem: function (k) {
        k = String(k);
        return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null;
      },
      setItem: function (k, v) { data[String(k)] = String(v); },
      removeItem: function (k) { delete data[String(k)]; },
      clear: function () { data = Object.create(null); },
      key: function (i) {
        var keys = Object.keys(data);
        return i >= 0 && i < keys.length ? keys[i] : null;
      },
      get length() { return Object.keys(data).length; }
    };
  };
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try {
      var probe = window[name];
      var testKey = '__sandbox_probe__';
      probe.setItem(testKey, '1');
      probe.removeItem(testKey);
    } catch (_err) {
      try {
        var mem = makeStore();
        Object.defineProperty(window, name, {
          configurable: true,
          enumerable: true,
          get: function () { return mem; }
        });
      } catch (_err2) {}
    }
  });
  var postToParent = function (payload) {
    try {
      window.parent.postMessage(payload, '*');
    } catch (_e) {}
  };
  postToParent({ __type: 'artifact-rendered' });
  var sendErr = function (msg) {
    postToParent({ __type: 'artifact-runtime-error', message: String(msg || 'Runtime script error') });
  };
  var formatArg = function (arg) {
    if (typeof arg === 'string') return arg;
    if (arg instanceof Error) return (arg.name ? arg.name + ': ' : '') + arg.message;
    if (arg && typeof arg === 'object' && arg.nodeType === 1 && arg.tagName) {
      return '<' + String(arg.tagName).toLowerCase() + (arg.id ? '#' + arg.id : '') + '>';
    }
    try {
      var seen = [];
      return JSON.stringify(arg, function (_k, v) {
        if (typeof v === 'object' && v !== null) {
          if (seen.indexOf(v) !== -1) return '[Circular]';
          seen.push(v);
        }
        return v;
      });
    } catch (_jsonErr) {
      return String(arg);
    }
  };
  ['log', 'info', 'warn', 'error', 'debug'].forEach(function (level) {
    var orig = window.console && window.console[level];
    if (typeof orig !== 'function') return;
    window.console[level] = function () {
      try {
        var parts = [];
        for (var i = 0; i < arguments.length; i++) {
          parts.push(formatArg(arguments[i]));
        }
        var text = parts.join(' ');
        if (text.length > 500) text = text.slice(0, 497) + '...';
        postToParent({ __type: 'artifact-console', level: level, text: text });
      } catch (_fmtErr) {}
      return orig.apply(window.console, arguments);
    };
  });
  window.addEventListener('securitypolicyviolation', function (ev) {
    var uri = ev && ev.blockedURI ? String(ev.blockedURI) : '';
    var directive = ev && ev.effectiveDirective ? String(ev.effectiveDirective) : 'resource';
    if (uri && (uri.indexOf('http://') === 0 || uri.indexOf('https://') === 0 || uri.indexOf('//') === 0)) {
      postToParent({ __type: 'artifact-csp-violation', blockedUri: uri, directive: directive });
    }
  });
  window.addEventListener('error', function (ev) {
    if (ev && ev.message) {
      sendErr(ev.message);
    }
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var r = ev && ev.reason;
    sendErr((r && r.message) || r || 'Unhandled promise rejection');
  });
})();
</script>`;

/**
 * Wraps user/model HTML inside a locked-down document with a strict zero-network CSP meta tag
 * and an ephemeral in-memory storage/console shim for rendering inside an <iframe sandbox="allow-scripts">
 * (without allow-same-origin).
 */
export function buildSandboxedHtmlDocument(
  rawHtml: string,
  options?: { theme?: 'light' | 'dark' },
): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_CSP}">`;
  const baseBg = options?.theme === 'dark' ? '#181715' : '#ffffff';
  const baseFg = options?.theme === 'dark' ? '#edeae4' : '#1a1917';
  const defaultBodyStyle = `<style data-sandbox-defaults>html, body { color-scheme: ${options?.theme === 'dark' ? 'dark' : 'light'}; }</style>`;
  const injectedHead = `${cspMeta}\n${defaultBodyStyle}\n${ARTIFACT_RUNTIME_SHIM}`;
  const hasHtmlShell = /<html[\s>]/i.test(rawHtml);

  if (hasHtmlShell) {
    if (/<head[\s>]/i.test(rawHtml)) {
      return rawHtml.replace(/<head([^>]*)>/i, (_m, attrs: string) => `<head${attrs}>\n${injectedHead}`);
    }
    return rawHtml.replace(/<html([^>]*)>/i, (_m, attrs: string) => `<html${attrs}><head>${injectedHead}</head>`);
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
${injectedHead}
<style>
  body { font-family: system-ui, -apple-system, sans-serif; margin: 16px; color: ${baseFg}; background: ${baseBg}; }
</style>
</head>
<body>
${rawHtml}
</body>
</html>`;
}

function normalizeRelativeRef(refPath: string): string {
  return refPath
    .replace(/[?#].*$/, '')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .toLowerCase();
}

function findMatchingProjectFile(
  refPath: string,
  files: Array<{ path: string; language: string; code: string }>,
): { path: string; language: string; code: string } | undefined {
  const norm = normalizeRelativeRef(refPath);
  if (!norm || /^(?:https?:|data:|blob:)/i.test(refPath)) return undefined;
  return (
    files.find((f) => normalizeRelativeRef(f.path) === norm) ??
    files.find((f) => normalizeRelativeRef(f.path).endsWith(`/${norm}`))
  );
}

/**
 * Inlines sibling stylesheet and script files from a multi-file Canvas bundle into the target
 * HTML document before wrapping it with the strict zero-network sandbox CSP shell.
 */
export function buildSandboxedMultiFileHtmlDocument(
  rawHtml: string,
  allFiles: Array<{ path: string; language: string; code: string }>,
  options?: { theme?: 'light' | 'dark' },
): string {
  if (!allFiles.length) {
    return buildSandboxedHtmlDocument(rawHtml, options);
  }

  let bundled = rawHtml.replace(
    /<link\b[^>]*rel=["']?stylesheet["']?[^>]*href=["']([^"']+)["'][^>]*\/?>|<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']?stylesheet["']?[^>]*\/?>/gi,
    (fullMatch, hrefA?: string, hrefB?: string) => {
      const targetHref = hrefA || hrefB || '';
      const matched = findMatchingProjectFile(targetHref, allFiles);
      if (!matched) return fullMatch;
      const safeCss = matched.code.replace(/<\/style/gi, '<\\/style');
      return `<style data-bundled-file="${matched.path.replace(/"/g, '&quot;')}">\n${safeCss}\n</style>`;
    },
  );

  bundled = bundled.replace(
    /<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (fullMatch, _preAttrs: string, srcVal: string) => {
      const matched = findMatchingProjectFile(srcVal, allFiles);
      if (!matched) return fullMatch;
      const safeJs = matched.code.replace(/<\/script/gi, '<\\/script');
      return `<script data-bundled-file="${matched.path.replace(/"/g, '&quot;')}">\n${safeJs}\n</script>`;
    },
  );

  return buildSandboxedHtmlDocument(bundled, options);
}

export function buildSandboxedSvgDocument(rawSvg: string): string {
  const safeSvg = sanitizeSvg(rawSvg);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">
<style>
  html, body { margin: 0; padding: 16px; min-height: 100%; display: grid; place-items: center; background: #ffffff; }
  svg { max-width: 100%; height: auto; }
</style>
</head>
<body>
${safeSvg}
</body>
</html>`;
}

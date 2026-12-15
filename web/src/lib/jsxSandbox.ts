import { transform } from 'sucrase';
import type { ArtifactProjectFile } from '../types/chat';
import { buildSandboxedHtmlDocument } from './sanitize';

let runtimePromise: Promise<string> | null = null;

/**
 * Fetches the pre-built React 19 sandbox runtime from /vendor/sandbox-react.js
 * on the parent origin so it can be embedded inline inside opaque sandboxed iframes.
 */
export async function loadSandboxReactRuntime(): Promise<string> {
  if (!runtimePromise) {
    runtimePromise = fetch('/vendor/sandbox-react.js')
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Sandbox React runtime missing (HTTP ${res.status})`);
        }
        return res.text();
      })
      .catch((err) => {
        runtimePromise = null;
        throw err;
      });
  }
  return runtimePromise;
}

/**
 * Compiles JSX/TSX source cleanly into CJS-wrapped browser JS via sucrase without dynamic code evaluation.
 */
export function compileJsxForSandbox(
  source: string,
  language: 'jsx' | 'tsx' = 'jsx',
): { compiledJs: string; error?: string } {
  try {
    const result = transform(source, {
      transforms:
        language === 'tsx' ? ['typescript', 'jsx', 'imports'] : ['jsx', 'imports'],
      jsxRuntime: 'classic',
      jsxPragma: 'React.createElement',
      jsxFragmentPragma: 'React.Fragment',
    });
    return { compiledJs: result.code };
  } catch (err) {
    return {
      compiledJs: '',
      error: err instanceof Error ? err.message : 'Failed to compile JSX/TSX code.',
    };
  }
}

function escapeInlineScript(script: string): string {
  return script.replace(/<\/script/gi, '<\\/script');
}

function normalizePosixPath(p: string): string {
  const parts: string[] = [];
  for (const segment of p.replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.join('/');
}

function dirnamePosix(p: string): string {
  const norm = normalizePosixPath(p);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? '' : norm.slice(0, idx);
}

const LUCIDE_SHAPES_SCRIPT = `
      var LUCIDE_SVG_PATHS = {
        Check: ['<polyline points="20 6 9 17 4 12" />'],
        X: ['<line x1="18" y1="6" x2="6" y2="18" />', '<line x1="6" y1="6" x2="18" y2="18" />'],
        Plus: ['<line x1="12" y1="5" x2="12" y2="19" />', '<line x1="5" y1="12" x2="19" y2="12" />'],
        Minus: ['<line x1="5" y1="12" x2="19" y2="12" />'],
        Search: ['<circle cx="11" cy="11" r="8" />', '<line x1="21" y1="21" x2="16.65" y2="16.65" />'],
        Play: ['<polygon points="6 3 20 12 6 21 6 3" />'],
        Pause: ['<rect x="6" y="4" width="4" height="16" />', '<rect x="14" y="4" width="4" height="16" />'],
        RotateCcw: ['<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />', '<polyline points="3 3 3 8 8 8" />'],
        RefreshCw: ['<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />', '<polyline points="21 3 21 8 16 8" />'],
        ChevronRight: ['<polyline points="9 18 15 12 9 6" />'],
        ChevronLeft: ['<polyline points="15 18 9 12 15 6" />'],
        ChevronDown: ['<polyline points="6 9 12 15 18 9" />'],
        ChevronUp: ['<polyline points="18 15 12 9 6 15" />'],
        ArrowRight: ['<line x1="5" y1="12" x2="19" y2="12" />', '<polyline points="12 5 19 12 12 19" />'],
        ArrowLeft: ['<line x1="19" y1="12" x2="5" y2="12" />', '<polyline points="12 19 5 12 12 5" />'],
        Star: ['<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />'],
        Heart: ['<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />'],
        Sparkles: ['<path d="M12 3l1.9 5.8L20 10.7l-6.1 1.9L12 18.4l-1.9-5.8L4 10.7l6.1-1.9Z" />'],
        AlertTriangle: ['<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />', '<line x1="12" y1="9" x2="12" y2="13" />', '<line x1="12" y1="17" x2="12.01" y2="17" />'],
        Copy: ['<rect x="9" y="9" width="13" height="13" rx="2" ry="2" />', '<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />'],
        Download: ['<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />', '<polyline points="7 10 12 15 17 10" />', '<line x1="12" y1="15" x2="12" y2="3" />'],
        Trash2: ['<polyline points="3 6 5 6 21 6" />', '<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />'],
        Settings: ['<circle cx="12" cy="12" r="3" />', '<path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />'],
        Sun: ['<circle cx="12" cy="12" r="4" />', '<path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />'],
        Moon: ['<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />']
      };
`;

/**
 * Wraps compiled React code + inline React 19 runtime inside our strict
 * isolated sandbox HTML envelope (zero network, no allow-same-origin).
 * Supports multi-file local imports (.js/.jsx/.ts/.tsx/.css/.json) from projectFiles.
 */
export function buildJsxSandboxDocument(
  source: string,
  reactRuntimeBundle: string,
  language: 'jsx' | 'tsx' = 'jsx',
  options?: {
    projectFiles?: ArtifactProjectFile[];
    entryPath?: string;
    theme?: 'light' | 'dark';
  },
): { html: string; compileError?: string } {
  const { compiledJs, error } = compileJsxForSandbox(source, language);
  if (error) {
    const escapedErr = error
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return {
      compileError: error,
      html: buildSandboxedHtmlDocument(
        `<div style="font-family:monospace;padding:16px;color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;"><strong>JSX/TSX Syntax Error:</strong><pre style="white-space:pre-wrap;margin-top:8px;">${escapedErr}</pre></div>`,
        { theme: options?.theme },
      ),
    };
  }

  const projectFiles = options?.projectFiles ?? [];
  const entryNormalized = normalizePosixPath(options?.entryPath || `entry.${language}`);
  const compiledModulesEntries: string[] = [];
  const jsonModules: Record<string, unknown> = {};
  const cssStyles: string[] = [];

  for (const file of projectFiles) {
    const normPath = normalizePosixPath(file.path);
    if (!normPath || normPath === entryNormalized) continue;
    const ext = normPath.split('.').pop()?.toLowerCase() ?? '';
    if (ext === 'css') {
      cssStyles.push(`/* ${normPath} */\n${file.code.replace(/<\/style/gi, '<\\/style')}`);
      continue;
    }
    if (ext === 'json') {
      try {
        jsonModules[normPath] = JSON.parse(file.code);
      } catch {
        jsonModules[normPath] = {};
      }
      continue;
    }
    if (ext === 'js' || ext === 'jsx' || ext === 'ts' || ext === 'tsx') {
      const modLang: 'jsx' | 'tsx' = ext === 'ts' || ext === 'tsx' ? 'tsx' : 'jsx';
      const compiled = compileJsxForSandbox(file.code, modLang);
      if (compiled.error) {
        const escapedErr = compiled.error
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        return {
          compileError: `${file.path}: ${compiled.error}`,
          html: buildSandboxedHtmlDocument(
            `<div style="font-family:monospace;padding:16px;color:#b91c1c;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;"><strong>Syntax Error in ${file.path}:</strong><pre style="white-space:pre-wrap;margin-top:8px;">${escapedErr}</pre></div>`,
            { theme: options?.theme },
          ),
        };
      }
      compiledModulesEntries.push(
        `${JSON.stringify(normPath)}: function(module, exports, require) {\n${escapeInlineScript(compiled.compiledJs)}\n}`,
      );
    }
  }

  const isDark = options?.theme === 'dark';
  const bodyBg = isDark ? '#181715' : '#ffffff';
  const bodyFg = isDark ? '#edeae4' : '#1c1917';
  const bundledCssBlock =
    cssStyles.length > 0 ? `<style data-bundled-css>\n${cssStyles.join('\n')}\n</style>` : '';

  const innerDocument = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      color: ${bodyFg};
      background: ${bodyBg};
      line-height: 1.5;
    }
    button, input, select, textarea { font: inherit; }
  </style>
  ${bundledCssBlock}
</head>
<body>
  <div id="root"></div>
  <script>${escapeInlineScript(reactRuntimeBundle)}</script>
  <script>
    (function() {
      var React = window.__SANDBOX_REACT__;
      var ReactDOMClient = window.__SANDBOX_REACT_DOM__;
      ${LUCIDE_SHAPES_SCRIPT}
      var iconProxy = typeof Proxy === 'function'
        ? new Proxy({}, {
            get: function(_t, prop) {
              var key = String(prop);
              if (key === '__esModule') return true;
              return function IconFallback(props) {
                var size = (props && (props.size || 16)) || 16;
                var shapes = LUCIDE_SVG_PATHS[key] || ['<rect x="4" y="4" width="16" height="16" rx="3" />', '<circle cx="12" cy="12" r="3" />'];
                return React.createElement('svg', {
                  xmlns: 'http://www.w3.org/2000/svg',
                  width: size,
                  height: size,
                  viewBox: '0 0 24 24',
                  fill: 'none',
                  stroke: (props && props.color) || 'currentColor',
                  strokeWidth: (props && props.strokeWidth) || 2,
                  strokeLinecap: 'round',
                  strokeLinejoin: 'round',
                  className: props && props.className,
                  'aria-hidden': 'true',
                  dangerouslySetInnerHTML: { __html: shapes.join('') }
                });
              };
            }
          })
        : {};
      var localModuleFns = {
        ${compiledModulesEntries.join(',\n        ')}
      };
      var localJsonData = ${JSON.stringify(jsonModules)};
      var localModuleCache = {};
      function normPath(p) {
        var parts = [];
        String(p || '').replace(/\\\\/g, '/').split('/').forEach(function (seg) {
          if (!seg || seg === '.') return;
          if (seg === '..') parts.pop();
          else parts.push(seg);
        });
        return parts.join('/');
      }
      function resolveLocal(fromFile, spec) {
        if (!spec || (spec.charAt(0) !== '.' && spec.charAt(0) !== '/')) return null;
        var baseDir = normPath(fromFile).split('/').slice(0, -1).join('/');
        var raw = spec.charAt(0) === '/' ? spec.slice(1) : (baseDir ? baseDir + '/' + spec : spec);
        var clean = normPath(raw);
        var candidates = [clean, clean + '.tsx', clean + '.ts', clean + '.jsx', clean + '.js', clean + '.json', clean + '/index.tsx', clean + '/index.ts', clean + '/index.jsx', clean + '/index.js'];
        for (var i = 0; i < candidates.length; i++) {
          var c = candidates[i];
          if (localModuleFns[c] || Object.prototype.hasOwnProperty.call(localJsonData, c)) return c;
        }
        return clean;
      }
      function makeRequire(currentPath) {
        return function require(spec) {
          if (spec === 'react') return React;
          if (spec === 'react-dom' || spec === 'react-dom/client') return ReactDOMClient;
          if (spec === 'lucide-react') return iconProxy;
          if (/\\.css(?:\\?.*)?$/i.test(spec)) return {};
          var resolved = resolveLocal(currentPath, spec);
          if (resolved && Object.prototype.hasOwnProperty.call(localJsonData, resolved)) {
            return localJsonData[resolved];
          }
          if (resolved && localModuleFns[resolved]) {
            if (Object.prototype.hasOwnProperty.call(localModuleCache, resolved)) {
              return localModuleCache[resolved].exports;
            }
            var subMod = { exports: {} };
            localModuleCache[resolved] = subMod;
            localModuleFns[resolved](subMod, subMod.exports, makeRequire(resolved));
            return subMod.exports;
          }
          throw new Error('Unsupported import "' + spec + '". Bundled: react, react-dom, lucide-react, and project files.');
        };
      }
      var exports = {};
      var module = { exports: exports };
      var require = makeRequire(${JSON.stringify(entryNormalized)});
      try {
        ${escapeInlineScript(compiledJs)}
        var candidate =
          (module.exports && (module.exports.default || module.exports)) ||
          exports.default ||
          (typeof App !== 'undefined' ? App : null);
        if (typeof candidate === 'function') {
          var root = ReactDOMClient.createRoot(document.getElementById('root'));
          root.render(React.createElement(candidate));
        } else if (React.isValidElement(candidate)) {
          var elRoot = ReactDOMClient.createRoot(document.getElementById('root'));
          elRoot.render(candidate);
        } else {
          window.parent.postMessage({
            __type: 'artifact-runtime-error',
            message: 'No React component default export (or App component) found to render.'
          }, '*');
        }
      } catch (runtimeErr) {
        window.parent.postMessage({
          __type: 'artifact-runtime-error',
          message: runtimeErr && runtimeErr.message ? runtimeErr.message : String(runtimeErr)
        }, '*');
        document.getElementById('root').innerHTML =
          '<pre style="color:#b91c1c;background:#fef2f2;padding:12px;border-radius:8px;white-space:pre-wrap;">' +
          (runtimeErr && runtimeErr.message ? runtimeErr.message : String(runtimeErr)) +
          '</pre>';
      }
    })();
  </script>
</body>
</html>`;

  return { html: buildSandboxedHtmlDocument(innerDocument, { theme: options?.theme }) };
}

export { dirnamePosix };

import { transform } from 'sucrase';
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

/**
 * Wraps compiled React code + inline React 19 runtime inside our strict
 * isolated sandbox HTML envelope (zero network, no allow-same-origin).
 */
export function buildJsxSandboxDocument(
  source: string,
  reactRuntimeBundle: string,
  language: 'jsx' | 'tsx' = 'jsx',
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
      ),
    };
  }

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
      color: #1c1917;
      background: #ffffff;
      line-height: 1.5;
    }
    button, input, select, textarea { font: inherit; }
  </style>
</head>
<body>
  <div id="root"></div>
  <script>${escapeInlineScript(reactRuntimeBundle)}</script>
  <script>
    (function() {
      var React = window.__SANDBOX_REACT__;
      var ReactDOMClient = window.__SANDBOX_REACT_DOM__;
      var exports = {};
      var module = { exports: exports };
      var iconProxy = typeof Proxy === 'function'
        ? new Proxy({}, {
            get: function(_t, prop) {
              return function IconFallback(props) {
                var text = props && props.children ? props.children : String(prop).slice(0, 2);
                return React.createElement('span', {
                  className: props && props.className,
                  'data-icon': String(prop),
                  style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75em', opacity: 0.75 }
                }, text);
              };
            }
          })
        : {};
      function require(spec) {
        if (spec === 'react') return React;
        if (spec === 'react-dom' || spec === 'react-dom/client') return ReactDOMClient;
        if (spec === 'lucide-react') return iconProxy;
        throw new Error('Unsupported import "' + spec + '". Bundled locally: react, react-dom, lucide-react.');
      }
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

  return { html: buildSandboxedHtmlDocument(innerDocument) };
}

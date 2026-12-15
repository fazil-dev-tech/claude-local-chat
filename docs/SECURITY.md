# Security Architecture & Hardening Review

## 1. Security Controls Implemented

1. **Localhost-Only Isolation (`server/src/middleware/localhostOnly.ts`, `server/src/index.ts`)**:
   - Server binds strictly to `127.0.0.1` (`never 0.0.0.0`).
   - Rejects requests without a localhost `Host` (`localhost`, `127.0.0.1`, `[::1]`) with `403`.
   - Rejects foreign `Origin` headers and `Sec-Fetch-Site: cross-site` with `403`.
   - CORS `Access-Control-Allow-Origin` reflects only the exact matching localhost origin (`never *`).
2. **Strict Content Security Policy (`server/src/middleware/security.ts`)**:
   - Helmet CSP enforces `default-src 'self'`, `script-src 'self'` (in production), `object-src 'none'`, `frame-ancestors 'none'`, `frame-src 'self'` (framing local `/artifact-sandbox.html` and `srcdoc` SVGs while blocking all external frames), `base-uri 'self'`, `upgradeInsecureRequests: null` (safe on `http://127.0.0.1`).
   - `/artifact-sandbox.html` serves with its own strict CSP (`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-ancestors 'self'`) so interactive HTML artifacts run scripts strictly inside an opaque `null`-origin `<iframe sandbox="allow-scripts">` without weakening the main app's `script-src 'self'` CSP.
3. **Secret Management & Redaction (`server/src/logger.ts`)**:
   - API keys live exclusively in gitignored server `.env`.
   - `redactSecrets()` masks all registered keys and token patterns (`Bearer`, `sk-`, `nvapi-`, `AIza`, `x-api-key`) across logs and upstream error payloads.
   - Automated build-grep test (`tests/web/bundleSecurity.test.ts`) confirms zero `nvapi-` keys or key variable names exist in `web/dist/` or `server/dist/`.
4. **XSS & Untrusted Content Sanitization (`web/src/lib/sanitize.ts`, `MarkdownRenderer.tsx`, `ArtifactPanel.tsx`)**:
   - Markdown renders via `react-markdown` without `rehype-raw` (raw `<script>`, `<iframe>`, `<img>` tags are escaped as inert text).
   - URLs filtered via `sanitizeUrl()` blocking `javascript:`, `vbscript:`, and `data:text/html`.
   - Filenames sanitized via `sanitizeFilename()`.
   - HTML artifacts run inside `/artifact-sandbox.html` framed with `<iframe sandbox="allow-scripts">` (NO `allow-same-origin`), an injected zero-network CSP `<meta>`, and an ephemeral in-memory `localStorage`/`sessionStorage` shim so apps like games initialize without `SecurityError` or parent storage access.
   - SVG artifacts are sanitized with `DOMPurify` (`FORBID_TAGS: ['script', 'foreignObject']`) and rendered with `sandbox=""`.
   - React JSX/TSX Canvas artifacts compile strictly with `sucrase` (`eval`-free) and inject a locally built `React 19` IIFE bundle (`/vendor/sandbox-react.js`) inside `<iframe sandbox="allow-scripts">` (no `allow-same-origin`) with </script> tag escaping and `default-src 'none'`.
   - Mermaid diagrams compile with `securityLevel: 'strict'` + `htmlLabels: false`, pass through `DOMPurify` SVG sanitization, and render inside `<iframe sandbox="">`.
5. **Agent Safety, SSRF Guard & Isolation (`server/src/agents/`)**:
   - All downstream agent/tool outputs wrapped in `<untrusted_agent_data>` isolation tags.
   - Strict per-agent tool allowlists (`calculator`, `json_validate`, `generate_image`, `web_search`, `fetch_url`). No shell, filesystem, or `.env` access.
   - `fetch_url` enforces `assertSafePublicUrl()` blocking localhost, RFC1918/CGNAT/link-local/IPv6 private ranges, cloud metadata hosts (`169.254.169.254`, `metadata.google.internal`), embedded credentials, DNS-rebinding private resolutions, and unsafe redirects.
   - ZIP downloads sanitize path segments to prevent path traversal / zip-slip (`web/src/lib/zipExport.ts`).
   - Safe recursive-descent math parser (`evaluateSafeMath`) with zero dynamic code evaluation.

---

## 2. Phase 7 Hardening & Self-Review Table

| Area | Review Check | Severity | Status / Resolution |
| --- | --- | --- | --- |
| **Auth / Secrets** | Ensure API keys from `apis.txt`/`.env` never reach `web/dist` or `/api/*` | Critical | Fixed & verified by `bundleSecurity.test.ts` + `security.test.ts` |
| **OWASP A01 Access Control** | Prevent DNS rebinding & cross-origin browser CSRF against localhost | High | Fixed: `Host` + `Origin` + `Sec-Fetch-Site` check in `localhostOnly.ts` |
| **OWASP A03 Injection / XSS** | Model output XSS, malicious filenames, SVG `<script>`, `eval()` | High | Fixed: DOMPurify, zero `rehype-raw`, safe math parser, sandboxed iframe |
| **OWASP A04 Insecure Design** | Unbounded multi-agent loops, token exhaustion, missing kill switch | High | Fixed: `RunBudgetTracker`, DAG cycle check, 1-shot schema repair, Global Kill Switch |
| **OWASP A05 Misconfiguration** | Helmet `upgrade-insecure-requests` breaking `http://127.0.0.1` | Medium | Fixed: `upgradeInsecureRequests: null` in `security.ts` |
| **Reliability** | React 19 concurrent batching dropping async title/final save | High | Fixed: synchronous `conversationsRef` snapshot in `chatStore.tsx` |
| **Reliability** | Historical `[mock:*]` directives leaking across Anthropic merged turns | Medium | Fixed: `getActiveMockDirective()` reads latest directive in `mock.ts` |
| **Reliability** | Modal tab state persisting stale initial tab across opens | Low | Fixed: keyed inner body remount in `AgentInspectorModal.tsx` & `SettingsModal.tsx` |

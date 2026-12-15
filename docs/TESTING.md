# Testing & Verification Report

## 1. Test Suites

| Suite | File | Scope |
| --- | --- | --- |
| SSE Chunk-Split Fuzzing | `tests/server/sseParser.test.ts` | 1-9 byte chunk fuzzing, split multi-byte UTF-8 emojis/Arabic RTL, CRLF/LF, malformed JSON tolerance |
| Pipeline & Budgeting | `tests/server/pipeline.test.ts` | Zod limits (200 msgs, 100k chars), NFC/null-byte normalization, pair trimming, vision fallback, pre-token retry vs no mid-stream retry |
| Error Taxonomy | `tests/server/errors.test.ts` | 401/403/429/5xx/timeout/context-length/content-filter mapping, Retry-After parsing, secret redaction |
| Provider Adapters | `tests/server/adapters.test.ts` | OpenAI, Anthropic (`thinking_delta`), Gemini (`thought: true`), custom adapters (SSE + non-SSE), truncated streams, missing key disablement |
| Multi-Agent Orchestrator | `tests/server/orchestrator.test.ts` | Key pools, 429 cooldown, 401 dead state, DAG cycle rejection & parallel concurrency, 1-shot schema repair, tool allowlists, SSRF guard (`assertSafePublicUrl`), ReAct tool loop, all 7 modes incl. `deep-research`, budget exhaustion, cancellation, kill switch, `/api/agents/*` routes |
| Security & Routes | `tests/server/security.test.ts` | Localhost-only Host/Origin/CORS checks, Helmet CSP, key zero-leak, `/api/chat`, `/api/title`, rate limiter `429` |
| Client Sanitization | `tests/web/sanitize.test.ts` | DOMPurify HTML/SVG/URL/filename sanitization, streaming markdown fence closing, artifact detection |
| Canvas & Multi-File Tools | `tests/web/canvasTools.test.ts` | Unified LCS diff (`diff.ts`), fflate ZIP + path-traversal blocking (`zipExport.ts`), sucrase JSX compilation (`jsxSandbox.ts`), multi-file & deliverable bundle extraction |
| Bundle Secret Scan | `tests/web/bundleSecurity.test.ts` | Greps `web/dist` and `server/dist` for key names/`nvapi-` and checks zero direct `eval(` in `src` |
| Playwright E2E | `tests/e2e/chat.spec.ts` | 2 full browser suites (15 workflows) against production build (`MOCK=1`), incl. Slash Commands, Deep Research, Multi-File Canvas/Diff/ZIP, React TSX Sandbox (`allow-scripts`), Projects, and WCAG accessibility DOM sanity audit |

---

## 2. Observed Execution Results

### `npm run verify` (`lint`, `typecheck`, `vitest run`, `build`)
- **Result**: PASS (`exit code 0`)
- **ESLint**: 0 errors, 0 warnings
- **TypeScript (`server` + `web`)**: 0 errors
- **Vitest**: **9 test files passed, 47 tests passed**

### Code Coverage (`npm run test:coverage`)
Measured via `@vitest/coverage-v8` across `server/src/core/**`, `server/src/agents/**`, `server/src/providers/{errors,sseParser}.ts`, and `web/src/lib/{sanitize,markdownStreaming}.ts`:
- **Overall**: **77.15% Stmts | 84.39% Funcs | 79.58% Lines**
- **`server/src/core`**: **80.99% Stmts | 81.54% Lines** (`validation.ts`: 100%)
- **`server/src/providers`**: **92.61% Stmts | 93.66% Lines** (`errors.ts`: 94.64%, `sseParser.ts`: 93.02%)
- **`server/src/agents`**: **72.88% Stmts | 75.40% Lines** (`dag.ts`: 95.23%, `schemaRepair.ts`: 96.66%, `definitions.ts`: 100%, `context.ts`: 94.44%, `keyRegistry.ts`: 84.00%, `budget.ts`: 82.22%, `orchestrator.ts`: 79.08%)
- **`web/src/lib`**: **84.17% Stmts | 89.51% Lines** (`sanitize.ts`: 90.90%, `markdownStreaming.ts`: 89.09%)

### Load / Smoke Test (`npm run test:load`)
Executed against the compiled production server (`MOCK=1`) with 24 concurrent requests mixing `/api/models`, `/api/title`, and single/parallel-DAG `/api/chat` SSE streams:
- `totalRequests`: `24` (concurrency `24`)
- `failures`: `0`
- `totalDurationMs`: `3965`
- `throughputReqPerSec`: `6.05`
- `p50Ms`: `95`, `p95Ms`: `3878`

### Playwright Chromium E2E (`npm run test:e2e`)
- **Result**: **2 passed (`22.9s` total; Test 1: `13.1s`, Test 2: `7.6s`)** covering send, stream, IndexedDB persistence across reload, auto-title, regenerate, mid-chat model switching, branching edit (`< 1/2 >`), Stop mid-stream, `401`/empty/mid-stream error handling, XSS neutralization, sandboxed HTML artifact preview, Parallel DAG + Inspector, Compare mode, Slash commands + Deep Research, Multi-File Canvas/Diff/ZIP download, React TSX isolated sandbox execution, Projects workspace creation, Settings modal, WCAG landmark/a11y checks, and deleting the active chat.

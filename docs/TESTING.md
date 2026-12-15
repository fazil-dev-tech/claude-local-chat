# Testing & Verification Report

## 1. Test Suites

| Suite | File | Scope |
| --- | --- | --- |
| SSE Chunk-Split Fuzzing | `tests/server/sseParser.test.ts` | 1-9 byte chunk fuzzing, split multi-byte UTF-8 emojis/Arabic RTL, CRLF/LF, malformed JSON tolerance |
| Pipeline & Budgeting | `tests/server/pipeline.test.ts` | Zod limits (200 msgs, 100k chars), NFC/null-byte normalization, pair trimming, vision fallback, pre-token retry vs no mid-stream retry |
| Error Taxonomy | `tests/server/errors.test.ts` | 401/403/429/5xx/timeout/context-length/content-filter mapping, Retry-After parsing, secret redaction |
| Provider Adapters | `tests/server/adapters.test.ts` | OpenAI, Anthropic, Gemini formats (SSE + non-SSE), truncated streams, missing key disablement |
| Multi-Agent Orchestrator | `tests/server/orchestrator.test.ts` | Key pools, 429 cooldown, 401 dead state, DAG cycle rejection & parallel concurrency, 1-shot schema repair, tool allowlists, all 6 modes, budget exhaustion, cancellation, kill switch, `/api/agents/*` routes |
| Security & Routes | `tests/server/security.test.ts` | Localhost-only Host/Origin/CORS checks, Helmet CSP, key zero-leak, `/api/chat`, `/api/title`, rate limiter `429` |
| Client Sanitization | `tests/web/sanitize.test.ts` | DOMPurify HTML/SVG/URL/filename sanitization, streaming markdown fence closing, artifact detection |
| Bundle Secret Scan | `tests/web/bundleSecurity.test.ts` | Greps `web/dist` and `server/dist` for key names/`nvapi-` and checks zero `eval(` in `src` |
| Playwright E2E | `tests/e2e/chat.spec.ts` | 11 full browser journeys against production build (`MOCK=1`), including accessibility DOM sanity audit |

---

## 2. Observed Execution Results

### `npm run verify` (`lint`, `typecheck`, `vitest run`, `build`)
- **Result**: PASS (`exit code 0`)
- **ESLint**: 0 errors, 0 warnings
- **TypeScript (`server` + `web`)**: 0 errors
- **Vitest**: **8 test files passed, 41 tests passed**

### Code Coverage (`npm run test:coverage`)
Measured via `@vitest/coverage-v8` across `server/src/core/**`, `server/src/agents/**`, `server/src/providers/{errors,sseParser}.ts`, and `web/src/lib/{sanitize,markdownStreaming}.ts`:
- **Overall**: **79.86% Stmts | 87.16% Funcs | 82.18% Lines**
- **`server/src/core`**: **80.99% Stmts | 81.54% Lines** (`validation.ts`: 100%)
- **`server/src/providers`**: **92.61% Stmts | 93.66% Lines** (`errors.ts`: 94.64%, `sseParser.ts`: 93.02%)
- **`server/src/agents`**: **77.35% Stmts | 79.76% Lines** (`dag.ts`: 95.23%, `schemaRepair.ts`: 96.66%, `definitions.ts`: 100%, `context.ts`: 94.44%, `keyRegistry.ts`: 84%, `budget.ts`: 82.22%)
- **`web/src/lib`**: **79.01% Stmts | 87.50% Lines** (`markdownStreaming.ts`: 89.74%, `sanitize.ts`: 84.84%)

### Load / Smoke Test (`npm run test:load`)
Executed against the compiled production server (`MOCK=1`) with 24 concurrent requests mixing `/api/models`, `/api/title`, and single/parallel-DAG `/api/chat` SSE streams:
- `totalRequests`: `24` (concurrency `24`)
- `failures`: `0`
- `totalDurationMs`: `3565`
- `throughputReqPerSec`: `6.73`
- `p50Ms`: `187`, `p95Ms`: `3487`

### Playwright Chromium E2E (`npm run test:e2e`)
- **Result**: **1 passed (`13.1s` test runtime, `16.6s` total)** covering send, stream, IndexedDB persistence across reload, auto-title (including after `+ New chat`), regenerate, mid-chat model switching, branching edit (`< 1/2 >`), Stop mid-stream, `401`/empty/mid-stream error handling, XSS neutralization, sandboxed HTML artifact preview (verifying interactive inline JS + `localStorage` shim inside `sandbox="allow-scripts"` without `allow-same-origin` in production), Parallel DAG orchestration + Agent Inspector modal, Compare mode, Settings modal, WCAG landmark/a11y checks, and deleting the active chat.

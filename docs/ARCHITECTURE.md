# System Architecture

## 1. System Context & Component Diagram

```
+-----------------------------+       SSE / JSON over HTTP        +----------------------------------+
|        Local Browser        | <-------------------------------> |   Express 5 Localhost Server     |
|    http://127.0.0.1:3000    |    (127.0.0.1 only, strict CORS)  |   server/src/app.ts & index.ts   |
+-----------------------------+                                   +----------------------------------+
| - React UI + ChatStore      |                                   | Middleware:                      |
| - IndexedDB + localStorage  |                                   |  RequestId -> Helmet ->          |
| - BroadcastChannel Sync     |                                   |  LocalhostOnly -> RateLimiter    |
| - DOMPurify + Sandboxed     |                                   +----------------+-----------------+
|   Canvas & React/Mermaid  |                                                    |
+-----------------------------+                                   +----------------v-----------------+
                                                                  | Core & Orchestration Layer       |
                                                                  | - core/pipeline.ts (single)      |
                                                                  | - agents/orchestrator.ts (7 modes|
                                                                  |   incl. deep-research & ReAct)   |
                                                                  | - agents/dag.ts (parallelism)    |
                                                                  | - agents/budget.ts (kill switch) |
                                                                  | - agents/keyRegistry.ts (health) |
                                                                  +----------------+-----------------+
                                                                                   |
                                                                  +----------------v-----------------+
                                                                  | Provider Adapters (stateless)    |
                                                                  | - formats/openai.ts (NIM/OAI)    |
                                                                  | - formats/anthropic.ts (thinking)|
                                                                  | - formats/gemini.ts (thought)    |
                                                                  | - custom.ts (Cosmos / custom)    |
                                                                  | - tools.ts (SSRF web, Flux, math)|
                                                                  | - mock.ts (MOCK=1 simulator)     |
                                                                  +----------------+-----------------+
                                                                                   |
                                                                                   v HTTPS
                                                                     External Model Endpoints
```

---

## 2. Layering Rules (Dependency Direction)

Strict unidirectional imports:
- **Server**: `routes/` -> `core/` & `agents/` -> `providers/` -> `logger.ts` / `config.ts`.
  - Route handlers perform boundary validation & SSE framing only; orchestration and business rules never live in routes.
  - `providers/` never imports from `routes/` or `agents/`.
- **Frontend**: `components/` -> `store/` & `hooks/` -> `lib/` -> `types/`.
  - Presentational components never perform raw `fetch` or storage mutations directly.

---

## 3. Configuration & Startup Validation

- Config loads via `loadConfig()` in `server/src/config.ts` from root `.env` (optional).
- Supports `MODEL_A_*` .. `MODEL_D_*` (or `MODEL_1_*` .. `MODEL_4_*` aliases) and `IMAGE_GEN_1_*` / `IMAGE_GEN_2_*`.
- Invalid port/integer bounds fall back safely or fail cleanly; missing `.env` or missing API keys disables individual models with explicit `disabledReason` messages rather than crashing startup (enabling zero-key startup with `MOCK=1`).
- Every loaded API key is registered in `setRegisteredSecrets()` so `redactSecrets()` masks them across all logs and HTTP errors.

---

## 4. Error Model

All HTTP JSON errors and SSE `error` events normalize to:

```ts
{
  code: 'AUTH' | 'RATE_LIMIT' | 'TIMEOUT' | 'NETWORK' | 'CONTEXT_TOO_LONG' | 'CONTENT_FILTERED' | 'UPSTREAM_5XX' | 'BAD_REQUEST' | 'UNKNOWN',
  message: string,    // always passed through redactSecrets()
  retryable: boolean,
  requestId?: string,
  details?: unknown,
  partialText?: string
}
```

---

## 5. Failure, Concurrency, & Cancellation Strategy

1. **Pre-token retry**: Only `429 RATE_LIMIT` and `5xx UPSTREAM_5XX` retry once with exponential backoff + jitter BEFORE the first `delta` token is emitted. Never retry mid-stream.
2. **Per-Key Health Circuit**:
   - `429`: marks key `cooling-down` for `Retry-After` (or 15s default) and selects the next healthy key/model.
   - `401`/`403` or >=80% rolling error rate (>=5 requests): marks key `dead` until recovered/reset.
3. **Parallel DAG Concurrency**: `DagScheduler` executes ready dependency-free nodes concurrently up to `maxConcurrency` (default 4) while updating a shared `RunBudgetTracker` and `RunScratchpad`.
4. **Abort Cascade**: Client disconnect (`res.on('close')` while `!res.writableEnded`), user Stop, or Global Kill Switch aborts the run's `AbortController`, cancelling every parallel upstream `fetch()` immediately.

---

## 6. Storage Versioning & Migration

- IndexedDB database `claude-local-chat` (`DB_VERSION = 1`) with `conversations` and `settings` stores, transparent `localStorage` fallback, `BroadcastChannel` + `storage` cross-tab sync, and `ExportBundle` (`version: 1`) JSON schema validation on import.
- On boot, any persisted message with `status === 'streaming'` is automatically migrated to `status: 'interrupted'` with Retry/Continue actions.

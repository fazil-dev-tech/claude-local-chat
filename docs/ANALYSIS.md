# System Analysis & Requirements Specification

## 1. Purpose & Scope

**Claude Local** is a localhost-only (`127.0.0.1`), stateless-server web application mimicking Claude's chat UX while supporting **multi-provider / multi-key LLM routing** and a **DAG-based Multi-Agent Orchestration Layer** built natively in TypeScript without external agent frameworks or server-side databases.

It is designed around the 6 NVIDIA NIM API keys/models specified in local configuration (plus compatibility with any OpenAI, Anthropic, Gemini, or custom REST/SSE API):
1. **Model A (`model-a`)**: `nvidia/nemotron-3.5-lightning-30b-a3b` — ultra-fast 30B MoE reasoning model (Router / Fast Coder / Worker).
2. **Model B (`model-b`)**: `nvidia/nemotron-3-ultra-550b-a55b` — flagship 550B MoE deep reasoning model (Planner / Architect / Judge / Synthesizer).
3. **Model C (`model-c`)**: `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` — multimodal vision + 65k-output reasoning model (Vision Analyst / Researcher / Independent Critic).
4. **Model D (`model-d`)**: `nvidia/cosmos3-nano` — spatial / physical-world reasoning endpoint (Specialist Worker).
5. **Image Gen Tool Pool (`flux-klein`, `flux-dev`)**: `black-forest-labs/flux-3-image-klein` & `black-forest-labs/flux.1-dev` — sandboxed image generation tool with key failover.

---

## 2. Requirements

### 2.1 Functional Requirements
- **FR-1 Multi-Model Chat**: Support single-turn and multi-turn conversations across up to 4 configured LLM models (plus optional Compare side-by-side mode), preserving per-message model attribution.
- **FR-2 Streaming SSE + Reasoning**: Stream incremental Markdown tokens (`delta`), thinking tokens (`reasoning`), token usage (`usage`), notices (`notice`), keep-alives (`ping`), and multi-agent timeline events (`plan`, `agent_start`, `agent_delta`, `agent_done`, `agent_error`, `budget_update`).
- **FR-3 Conversation Management**: Browser-only persistence (IndexedDB with `localStorage` fallback), date-grouped searchable sidebar, pinning, renaming, deleting, branching edits (`< 1/2 >`), assistant regenerations, continuation on `length` / interruption, and JSON export/import.
- **FR-4 Attachments**: Client-side image resizing (<= 1568px, base64), text/code ingestion, and client-side PDF-to-text extraction (`pdfjs-dist`).
- **FR-5 Artifacts-lite**: Sandboxed side-panel preview for large `html`, `svg`, and `markdown` blocks without `allow-same-origin` or network access.
- **FR-6 Key Health & Failover Registry**: Track per-key health (`healthy`, `cooling-down`, `dead`), rolling error rates, `429` cooldown timers, and configurable key-pool round-robin/failover (off by default).
- **FR-7 Multi-Agent Orchestration**: Selectable per chat across 6 modes: `Single`, `Auto`, `Pipeline`, `Parallel`, `Debate`, and `Writer-Critic`. DAG execution with bounded concurrency, Zod schema validation (1 repair retry), shared scratchpad, and budget limits.
- **FR-8 Observability & Kill Switch**: Structured per-step logs (`runId`, `agentId`, `model`, `inputHash`, `tokens`, `latencyMs`, `outcome`), UI Run Inspector, and global Kill Switch aborting all in-flight streams.

### 2.2 Non-Functional Requirements
- **NFR-1 Security**: Localhost-only binding (`127.0.0.1`), strict Host/Origin/CORS rejection, Helmet CSP, DOMPurify sanitization, zero API keys in browser bundle/logs/errors, untrusted agent output isolation, allowlisted agent tools.
- **NFR-2 Performance**: Smooth 60fps UI streaming via `requestAnimationFrame` delta batching; concurrent parallel DAG execution up to configured concurrency (default 4); lazy-loaded PDF worker.
- **NFR-3 Reliability**: Upstream timeouts on all calls, pre-first-token retry on 429/5xx, immediate `AbortController` propagation on Stop/disconnect, reload recovery of interrupted streams.
- **NFR-4 Accessibility**: WCAG 2.1 AA semantics, keyboard navigation (`Ctrl+K`, `Ctrl+Shift+O`, `Esc`), visible focus rings, `aria-live="polite"` stream announcements, `dir="auto"` RTL/Unicode support.
- **NFR-5 Maintainability**: Strict TypeScript (`noUncheckedIndexedAccess`), ESLint, Prettier, layered modules, >= 80% test coverage on core logic.

---

## 3. User Stories & Acceptance Criteria

1. **Dual/Multi-Model Streaming Chat**:
   - *Given* at least one model key is configured (or `MOCK=1`), *when* a user submits a prompt, *then* tokens stream smoothly into the UI, code blocks highlight cleanly, and the conversation saves in IndexedDB across browser reloads.
2. **Orchestrated Multi-Agent Run**:
   - *Given* the user selects `Auto`, `Pipeline`, `Parallel`, `Debate`, or `Writer-Critic`, *when* they send a complex task, *then* the collapsible Agent Activity Timeline displays the execution plan, active agents/models, token budget, and latencies while streaming only the final synthesized response into the main bubble.
3. **Key Health & Failover**:
   - *Given* a key receives HTTP `429` or `401`, *when* the registry records the failure, *then* `429` enters `cooling-down` with a cooldown timer and `401` marks the key `dead`, automatically falling back to the agent's next preferred model or pool key.
4. **Stop / Kill Switch Cancellation**:
   - *Given* a single or parallel multi-agent run is streaming, *when* the user clicks **Stop**, presses `Esc`, or triggers the **Kill Switch**, *then* all upstream `fetch` requests abort immediately and partial synthesized text is preserved with `Stopped` status.
5. **Branching Edit & Regenerate**:
   - *Given* a multi-turn chat, *when* the user edits an earlier prompt or regenerates any assistant reply, *then* prior branches remain accessible via `< 1 / 2 >` switchers without losing history.

---

## 4. Domain Model & State Machines

### Key Health State Machine
```
   +-----------+   HTTP 429 / >=3 5xx   +---------------+
   |  healthy  | ---------------------> | cooling-down  |
   +-----------+                        +---------------+
      ^     |                                   |
      |     | HTTP 401/403 or                   | cooldown expires
      |     | >=80% rolling error (>=5 reqs)    v
      |     +-------------------------> +------+------+
      |          manual reset           |    dead     |
      +-------------------------------- +-------------+
```

### Orchestration Run State Machine
```
  [queued] --> [planning/routing] --> [running_dag] --> [synthesizing] --> [complete]
                     |                      |                  |
                     +---(Stop / Kill)------+------------------+--> [aborted]
                     +---(Budget / Critical Failure)--------------> [failed / partial]
```

---

## 5. Critical Data Flows

### Flow 1: Multi-Agent Parallel DAG Execution
```
User Prompt -> POST /api/chat (mode=parallel)
  -> BudgetTracker + AbortController registered in KillSwitchManager
  -> Planner (Model B: Ultra 550B) emits validated DAG JSON (cycle-checked)
  -> SSE: event: plan
  -> DagScheduler runs independent nodes concurrently (maxConcurrency=4):
       |-- Researcher (Model C: Omni 30B) -> SchemaValidate -> Scratchpad
       +-- Coder      (Model A: Lightning) -> SchemaValidate -> Scratchpad
  -> Critic (Model C: Omni 30B, distinct from Coder) audits Coder output
  -> Synthesizer (Model B: Ultra 550B) streams final delta -> SSE: delta
  -> SSE: budget_update -> usage -> done
```

### Flow 2: Schema Validation & One-Shot Repair
```
Agent Raw Output -> extractJson() -> zod.safeParse()
   |-- valid   --> store structured summary in Scratchpad
   +-- invalid --> 1 repair call with exact Zod issue list -> zod.safeParse()
                     |-- valid   --> mark repaired=true, store in Scratchpad
                     +-- invalid --> fail node cleanly -> fallback model or partial
```

### Flow 3: Client Disconnect / Abort Cascade
```
Browser clicks Stop / Esc / closes tab
  -> fetch AbortController.abort()
  -> Server res.on('close') detects !writableEnded
  -> Run AbortController aborts -> cancels DagScheduler + all parallel fetch() signals
  -> Upstream NVIDIA NIM / OpenAI / Anthropic / Gemini sockets closed immediately
```

---

## 6. Top-10 Technical Risks & Mitigations

| # | Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- | --- |
| 1 | Infinite agent loops or runaway token spend | Medium | High | Strict `RunBudgetTracker` (`maxAgentCalls`, `maxTotalTokens`, `maxWallTimeMs`), `maxLoopIterations <= 3`, DAG cycle check, Global Kill Switch |
| 2 | API key exposure in logs, errors, or bundle | Low | Critical | Server-only `.env`, `redactSecrets()` on every log/error, build-grep test for `nvapi-` & env names |
| 3 | Prompt injection via untrusted tool/agent output | Medium | High | Delimited `<untrusted_data>` wrapping, no raw transcript sharing, no shell/env tools, DOMPurify + `sandbox` iframes |
| 4 | Schema drift / unparseable JSON from LLMs | High | Medium | JSON fence extractor, Zod validation, max 1 repair retry, model fallback, non-critical graceful continuation |
| 5 | Rate-limit (429) cascading across parallel agents | Medium | Medium | Per-key cooldown registry, configurable concurrency cap, fallback preferredModels chain |
| 6 | React state batching dropping async title/saves | Medium | Medium | Synchronous snapshot ref store (`applyConversationsUpdate`) decoupled from React render timing |
| 7 | Client disconnect leaving orphaned upstream streams | Medium | High | `res.on('close')` + `req.socket.on('close')` linked to root `AbortController` passed to all DAG workers |
| 8 | Browser storage quota exceeded with large images | Medium | Medium | Client resize <= 1568px, `QuotaExceededError` detector triggering Export JSON banner |
| 9 | XSS via model-generated HTML/SVG/Markdown/filenames | Medium | High | No `rehype-raw`, URL protocol allowlist, `sanitizeFilename`, DOMPurify, `sandbox="allow-scripts"` without `allow-same-origin` |
| 10 | Partial UTF-8 / split SSE lines corrupting stream | Medium | Medium | Streaming `TextDecoder({ stream: true })`, byte-fuzzed incremental SSE parser |

---

## 7. Edge-Case Catalog (Comprehensive)

- **Chat & Input**: empty/whitespace prompt, 100k-char paste, rapid double-click send, HTML/script-like prompt text, RTL + multi-byte emoji split across TCP chunks, extremely long unbreakable single lines, refresh mid-stream, multiple tabs open.
- **Streaming & Network**: Stop (`Esc`/button) mid-stream, network loss mid-stream, server restart mid-stream, client disconnect mid-DAG, empty model response (`stop` with 0 chars), truncated SSE without `[DONE]`, malformed JSON lines mid-stream.
- **Providers & Keys**: 401/403 `AUTH` (`dead` key), 429 `RATE_LIMIT` (`cooling-down` timer + failover), 5xx retry once pre-first-token, no retry post-first-token, timeout abort, missing `.env` / disabled model, content filter refusal, image sent to non-vision model.
- **Orchestration & Tools**: DAG cycle detected, non-critical worker fails, critical synthesizer fails (partial summary returned), schema repair succeeds vs fails after 1 retry, budget exhausted (`maxAgentCalls` / `maxTotalTokens` / `maxWallTimeMs`), Writer-Critic hits `maxLoopIterations`, tool denied by allowlist, Global Kill Switch activated mid-run.
- **Storage & Files**: IndexedDB blocked -> `localStorage` fallback, `QuotaExceededError` warning + JSON export, malformed import JSON, oversized image/PDF/text file, scanned image-only PDF with zero text, deleting active chat.

---

## 8. STRIDE-Lite Threat Model

- **Assets**: Server `.env` API keys, user chat history in IndexedDB, host workstation integrity.
- **Entry Points**: Local HTTP API (`/api/*`), Vite dev proxy, rendered Markdown/Artifact DOM, imported JSON files, untrusted model/tool outputs.
- **Attackers**: Malicious websites attempting DNS rebinding / CSRF against `127.0.0.1:3000`; prompt-injected model outputs trying XSS or tool abuse; oversized payloads attempting local DoS.
- **Mitigations**: `127.0.0.1` binding only; strict `Host` + `Origin` + `Sec-Fetch-Site` check; Helmet strict CSP; `20MB` body limit + rate limiter (`60 req/min`); DOMPurify + `sandbox` iframes; zero shell/FS/env tools for agents.

---

## 9. Tech Stack Decision Table

| Layer | Choice | Why |
| --- | --- | --- |
| Runtime | Node 24 + TypeScript 5.9 | Native `fetch`, `AbortController`, ESM, Web Streams, strict static safety |
| Server | Express 5 + Helmet 9 + Zod 4 | Minimal, battle-tested, clean SSE control, strict validation |
| Frontend | React 19 + Vite 8 + Tailwind CSS v4 | Fast HMR, CSS custom properties, responsive warm UI |
| Markdown/Math | `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex` + `rehype-highlight` + `DOMPurify` | Safe AST rendering without raw HTML execution |
| Persistence | IndexedDB + `localStorage` fallback | Zero server database, large binary image support, offline resilience |
| Testing | Vitest 5 + Supertest + Playwright | Fast unit/fuzz/contract tests + real Chromium production E2E |

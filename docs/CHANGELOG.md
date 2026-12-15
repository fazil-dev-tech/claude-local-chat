# Changelog

## 1.2.2 — Artifact Preview & Canvas Studio Overhaul
- **Sandbox Handshake & Rendering Fixes (`web/src/components/ArtifactPanel.tsx`, `web/public/artifact-sandbox.html`, `web/src/lib/sanitize.ts`)**:
  - Fixed the `v2` `Canvas -> Apply & Preview` and tab-switch blank/dead iframe race condition caused by stale `iframeLoadedRef` state when remounting `<iframe key={renderKey}>`. Replaced with lifecycle-reset handshake refs, `artifact-ping` recovery, and explicit `artifact-rendered` acknowledgment.
  - Added multi-file HTML `<link rel="stylesheet">` / `<script src>` bundling (`buildSandboxedMultiFileHtmlDocument`) and multi-file React local relative imports + CSS bundling (`buildJsxSandboxDocument`) plus upgraded inline Lucide SVG icon fallbacks.
  - Added captured `console.*` streaming + blocked external CDN (`securitypolicyviolation`) telemetry into a collapsible **Sandbox Console** drawer with 1-click **Fix with AI** and **Inline offline with AI** actions.
- **Studio Header & Controls (`web/src/components/ArtifactPanel.tsx`)**:
  - Rebuilt the cramped `56px` panel header into a crisp non-clipping two-row header so titles, `vN` badges, and security pills never truncate or wrap awkwardly.
  - Added Desktop / Tablet (`768px`) / Mobile (`375px`) viewport switcher, Light/Dark preview surface toggle, Expand/Fullscreen Studio overlay (`Esc` to collapse), draggable left-edge resize handle (`420px–920px`), lazy syntax-highlighted `Code` viewer with line numbers & wrap toggle, `+ Add file` creator, and `Live sync` / `Ctrl+Enter` apply in `Canvas`.

## 1.2.1 — Response Speed, Reasoning Depth Controls, Model-D Repair & Task Naming
- **Speed & Reliability Fixes (`server/src/`)**:
  - Added explicit `depth` selector (`'fast' | 'balanced' | 'deep'`) across API schema, `pipeline.ts`, `orchestrator.ts`, `TopBar.tsx`, and `/fast` `/balanced` `/deep` composer commands. Eliminated forced 16,384-token silent thinking stalls in `fast` (`~0.8s-2s`) and `balanced` (`~1k` capped `reasoning_budget`, strictly `< max_tokens`) modes so queries never exhaust tokens silently and falsely trigger Retry.
  - Added deterministic local `Auto` fast-path for short conversational prompts (skipping extra Router LLM roundtrips), fast single-wave parallel execution for `fast` DAG runs, and `repairJsonStringControlChars` in `schemaRepair.ts` to auto-heal unescaped newlines/trailing commas before triggering repair retries.
  - Replaced deprecated/404 `cosmos3-nano` default on `model-d` with live `nvidia/nemotron-3.5-super-vl-120b-a12b` (`openai` SSE, vision-enabled, `131k` context), added Vercel 42s specialist wall-time capping before the 60s platform socket limit, and enabled `trust proxy` on Vercel.
- **Task-Based Naming & Mode Guide UX**:
  - Renamed models cleanly by task/strength (`Fast Chat & Code`, `Deep Reasoning & Architect`, `Vision & Review`, `Heavy Coding & Vision`), clarified orchestration dropdown labels (`Quick Chat (Single)`, `Smart Auto (Adaptive)`, `Parallel Team (DAG)`, etc.), and added a `Models, Modes & Depth Guide` dialog cleanly outside the sticky `<header>` stacking context.

## 1.2.0 — Deep Research, SSRF-Safe Tools, Canvas Studio, JSX/Mermaid Sandboxes & Workspaces
- **Orchestration & Reasoning (`server/src/`)**:
  - Added `deep-research` 7th orchestration mode (parallel sub-question `researcher` workers -> cross-model `critic` verification -> cited synthesis).
  - Implemented allowlisted SSRF-hardened `web_search` and `fetch_url` tools (`assertSafePublicUrl` blocking loopback, RFC1918/CGNAT/link-local, metadata endpoints, embedded credentials, DNS rebinding, and unsafe redirects).
  - Upgraded specialist ReAct execution loop (up to 2 `[TOOL:...]` rounds before final JSON validation) and added Anthropic `thinking_delta` + Gemini `thought: true` `reasoning` SSE extraction.
- **Canvas, Multi-File ZIP, JSX/TSX & Mermaid (`web/src/components/ArtifactPanel.tsx`, `web/src/lib/`)**:
  - Upgraded side panel into a tabbed Canvas workspace (`Preview`, `Code`, `Canvas` live editor with v1 reset + version counter, `Diff` unified LCS viewer, and `Canvas AI` quick/custom revision actions).
  - Added local `sucrase`-compiled React 19 JSX/TSX preview inside `/artifact-sandbox.html` (`sandbox="allow-scripts"`, no `allow-same-origin`) powered by `/vendor/sandbox-react.js` (`scripts/build-sandbox-runtime.mjs`), strict `securityLevel: 'strict'` Mermaid SVG previews, and `fflate` multi-file `.zip` exports with path-traversal protection.
  - Enhanced `AgentTimeline` with clickable citations, critic score badges, and 1-click deliverable bundle open buttons.
- **Projects, Personas, Memory, Prompt Library & Composer**:
  - Added Project Workspaces with pinned Knowledge Docs, customizable Personas (`Claude Balanced`, `Claude Code Architect`, `Deep Research Analyst`, `Strict Security Auditor`), toggleable Persistent Browser Memory, custom 2-model Compare pair & Budget overrides in Settings (`SettingsModal.tsx`), plus `/single`..`/debug`/`/compact`/`/export` Slash Commands, `@` Context Mentions, Prompt Library quick-picker, scanned-PDF vision rasterization fallback, Image Lightbox, Read Aloud TTS, and progressive Web Speech dictation.
- **Tests & Docs**:
  - Expanded Vitest coverage (`47` tests across `9` files incl. `canvasTools.test.ts`, SSRF checks, ReAct/Deep Research, and Anthropic/Gemini thinking tests) and Playwright E2E (`2` specs covering `15` full browser workflows).

## 1.1.2 — Interactive Artifact Sandbox, Auto-Title & Wall-Time Fixes
- Served interactive HTML artifacts via `/artifact-sandbox.html` with a dedicated `default-src 'none'; script-src 'unsafe-inline'; frame-ancestors 'self'` CSP inside `<iframe sandbox="allow-scripts">` (without `allow-same-origin`), solving the production CSP block where inline scripts inside `srcdoc` inherited `script-src 'self'` from the main page.
- Added an ephemeral in-memory `localStorage`/`sessionStorage` shim plus runtime error reporter + reload button to `ArtifactPanel` so HTML games/apps (e.g., 2048 high-score state) execute safely inside the null-origin sandbox.
- Fixed auto-title generation for chats started via the sidebar `+ New chat` button and enabled `disableThinking` (`maxTokens: 64`) in `/api/title`.
- Raised default `AGENT_MAX_WALL_TIME_MS` to `300000` (5 min), mapped wall-time exhaustion to `TIMEOUT`, split `inputTokensUsed`/`outputTokensUsed` in `RunBudgetTracker`, and switched tiny token metrics to crisp `tabular-nums`.

## 1.1.1 — Live NIM Structured-JSON & Stream Hardening
- Added `disableThinking` flag for structured-JSON specialist calls & schema repair retries in `openai.ts` and `orchestrator.ts` (prevents thinking models from consuming specialist `maxTokens` inside `reasoning_content`), and raised specialist `maxTokens` / `AGENT_MAX_CALLS` (`12`) defaults.
- Forwarded `reasoning` SSE events in Single mode (`server/src/core/pipeline.ts`) so `Model Thinking` disclosures work in both `Single` and `Auto -> single` flows.
- Surfaced mid-stream `synthesizer` errors with `partialText` preservation and `finishReason: 'error'` rather than silent `'stop'`.
- Preserved `req.system` on Cosmos multimodal array requests and checked HTTP 200 JSON error bodies in `custom.ts`.
- Propagated `retryAfterMs` to `KeyHealthRegistry`, fixed `RunBudgetTracker.incrementLoopIteration()` boundary reporting, and tracked pre-DAG image tool calls in run budgets and timelines.

## 1.1.0 — Multi-Key Registry & Multi-Agent Orchestration Layer
- Expanded provider configuration from 2 to **4 LLM/multimodal slots** (`model-a`..`model-d`) plus **2 image-generation endpoints** (`flux-klein`, `flux-dev`) tailored to the NVIDIA NIM keys in local `.env`.
- Added `reasoning_content` (`reasoning` SSE event) and model-specific `extraBody` support for Nemotron thinking models.
- Added `/server/src/agents/` orchestration layer:
  - `KeyHealthRegistry` with `healthy`/`cooling-down`/`dead` circuit states, rolling error rates, 429 cooldowns, and opt-in key pools (`KEY_POOL_ENABLED`).
  - Declarative specialist definitions (`Router`, `Planner`, `Researcher`, `Coder`, `Critic`, `Synthesizer`) with Zod output schemas and 1-shot repair retries.
  - Topological DAG scheduler with cycle detection, bounded concurrency, shared scratchpad, and untrusted output isolation.
  - All 6 orchestration modes: `Single`, `Auto`, `Pipeline`, `Parallel`, `Debate`, and `Writer-Critic`.
  - Allowlisted tools (`calculator`, `json_validate`, `generate_image`) without `eval`.
  - Per-run safety budgets (`maxAgentCalls`, `maxTotalTokens`, `maxWallTimeMs`, `maxLoopIterations`) and Global Kill Switch (`/api/agents/kill-switch`).
- Added frontend Orchestration Mode selector, collapsible Agent Activity Timeline, Reasoning disclosure, and Multi-Agent & Key Health Inspector modal.
- Added comprehensive Vitest coverage, 24-concurrent load smoke test, GitHub Actions CI workflow, and `/docs/*` engineering documentation.

## 1.0.0 — Initial Localhost Dual-Model Chat Application
- Localhost-only (`127.0.0.1`) Express 5 + React 19 + Vite 8 + Tailwind CSS v4 chat application.
- OpenAI-compatible, Anthropic-style, Gemini-style, custom, and `MOCK=1` adapters with byte-safe SSE parser, pipeline normalization, context budgeting, and pre-token retry.
- Browser-only IndexedDB + `localStorage` persistence, `BroadcastChannel` multi-tab sync, branching edit/regenerate tree, image resizing, PDF-as-text extraction, DOMPurify sanitization, and sandboxed HTML/SVG/Markdown Artifacts-lite preview.

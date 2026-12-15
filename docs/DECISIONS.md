# Architectural Decision Records (ADR)

## ADR-001: Mapping the 6 API Keys in `apis.txt` by Model Strength
- **Decision**: Assign the 4 LLM/multimodal keys to distinct model slots (`model-a` Lightning 30B, `model-b` Ultra 550B, `model-c` Nano Omni 30B Vision, `model-d` Cosmos 3 Nano) and assign the 2 Flux keys (`flux-3-image-klein`, `flux.1-dev`) to a sandboxed `generate_image` server tool with round-robin/failover.
- **Alternatives Considered**: Putting all 4 keys in a single homogeneous key pool; ignoring Flux/Cosmos keys.
- **Why**: Different models excel at different agent roles (fast routing/coding vs. 550B deep planning/synthesis vs. vision/critique vs. spatial reasoning vs. image generation). Using an independent model (`model-c` / `model-b`) as `Critic` avoids blind spots where an author model repeats its own mistakes.

## ADR-002: Key Pooling Configurable and    Off by Default
- **Decision**: `KEY_POOL_ENABLED` defaults to `false`; comma-separated `MODEL_*_API_KEYS` enables round-robin + failover when explicitly opted in.
- **Alternatives Considered**: Always pooling all keys by default.
- **Why**: Many providers prohibit multi-account pooling to bypass rate limits, and org-scoped keys share quota anyway. Opt-in pooling + per-key cooldown respects provider terms while supporting multi-key throughput when explicitly permitted.

## ADR-003: Single-Model Fast Path vs. DAG Multi-Agent Orchestrator
- **Decision**: Keep `Single` mode fast and direct via `core/pipeline.ts`; add `Auto`, `Pipeline`, `Parallel`, `Debate`, and `Writer-Critic` via `agents/orchestrator.ts` on top of the exact same `ProviderAdapter` interface.
- **Alternatives Considered**: Routing every message through a multi-agent loop.
- **Why**: Simple queries incur unnecessary latency/cost if forced through multiple LLM calls. `Auto` uses the fast 30B `Router` to escalate only when multi-agent roles genuinely add value.

## ADR-004: Schema Repair Capped at 1 Retry + Non-Critical Graceful Degradation
- **Decision**: Validate every structured agent output with Zod; allow at most 1 repair attempt with exact validation issues; fall back to next `preferredModels[]` entry on failure; continue with warning if `critical === false`.
- **Alternatives Considered**: Unbounded retry loops or failing the whole run on any sub-agent error.
- **Why**: Bounded repair eliminates infinite loops and token exhaustion while keeping partial utility intact.

## ADR-005: Synchronous Store Snapshot (`conversationsRef`) for React 19
- **Decision**: Compute next conversation state synchronously against `conversationsRef.current` in `chatStore.tsx` before calling `setConversations`, rather than mutating closure variables inside `setState((prev) => ...)`.
- **Alternatives Considered**: Relying on `setState` updater callbacks to populate `finalConv`.
- **Why**: React 19 concurrent batching defers state updater execution until render, which caused async persistence and auto-titling to miss newly finalized conversations (detected by our Playwright E2E test).

## ADR-006: Browser-Only IndexedDB + `localStorage` Fallback (No Server DB)
- **Decision**: Store all conversations and settings strictly in browser IndexedDB (`claude-local-chat`), falling back automatically to `localStorage`.
- **Alternatives Considered**: SQLite on server.
- **Why**: Satisfies the zero-database stateless server constraint while supporting multi-MB resized image attachments and JSON backup/restore.

## ADR-007: Strict Localhost Security & Sandboxed Artifact Iframe
- **Decision**: Bind exclusively to `127.0.0.1`, enforce `Host`/`Origin`/`Sec-Fetch-Site`, lock Helmet CSP (`script-src 'self'`, `upgradeInsecureRequests: null`), sanitize markdown with `DOMPurify` + zero `rehype-raw`, and render HTML artifacts inside `<iframe sandbox="allow-scripts">` (no `allow-same-origin`) with injected `default-src 'none'` CSP.
- **Alternatives Considered**: Allowing `rehype-raw` or `allow-same-origin` in previews.
- **Why**: Prevents XSS, DNS rebinding, and malicious model outputs from reading IndexedDB or calling local API endpoints.

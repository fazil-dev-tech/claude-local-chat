# HTTP & SSE API Contract

All endpoints bind exclusively to `127.0.0.1` and reject non-localhost `Host`, foreign `Origin`, or `Sec-Fetch-Site: cross-site` requests with `403 Forbidden`.

---

## 1. `GET /api/health`
- **Auth / Rate limit**: Localhost-only; exempt from chat rate limiter.
- **Response (`200`)**:
  ```json
  {
    "status": "ok",
    "uptimeSeconds": 12,
    "mockMode": false,
    "envFileFound": true,
    "models": [
      { "id": "model-a", "displayName": "Nemotron 3.5 Lightning 30B", "enabled": true }
    ]
  }
  ```

---

## 2. `GET /api/models`
- **Response (`200`)**: Returns public capabilities and enabled status for all 4 LLM model slots (`model-a`..`model-d`). Never returns API keys.
  ```json
  {
    "mockMode": false,
    "models": [
      {
        "id": "model-a",
        "displayName": "Nemotron 3.5 Lightning 30B",
        "roleTag": "Fast Router & Coder",
        "capabilities": { "images": false, "maxContextTokens": 131072 },
        "enabled": true,
        "format": "openai",
        "streaming": "sse"
      }
    ]
  }
  ```

---

## 3. `POST /api/chat` (SSE Stream)
- **Rate limit**: `RATE_LIMIT_RPM` (default `60` req/min). Body max: `20 MB`.
- **Request Schema (`chatRequestSchema` in `server/src/core/validation.ts`)**:
  - `modelId`: string (1..128)
  - `mode`: `'single' | 'auto' | 'pipeline' | 'parallel' | 'debate' | 'writer-critic' | 'deep-research'` (default `'single'`)
  - `depth`: `'fast' | 'balanced' | 'deep'` (default `'balanced'` — controls NIM thinking budgets (`0` / `~1k` / `up to 16k`), Auto fast-path, and parallel DAG complexity)
  - `budget?`: `{ maxAgentCalls?, maxTotalTokens?, maxWallTimeMs?, maxLoopIterations?, maxConcurrency? }`
  - `messages`: `1..200` messages; each text part `<= 100,000` chars; images `png|jpeg|webp|gif` base64 `<= 14MB` chars
  - `system?`: string (`<= 100,000` chars)
  - `temperature?`: `0..2`
  - `maxTokens?`: `1..200,000`
- **Validation Error (`400` / `413` / `429`)**:
  ```json
  {
    "error": {
      "code": "BAD_REQUEST",
      "message": "...",
      "requestId": "uuid"
    }
  }
  ```
- **SSE Events (`200 text/event-stream`)**:
  - `start`: `{ type: "start", model }`
  - `reasoning`: `{ type: "reasoning", text }` (thinking tokens from OpenAI `reasoning_content`, Anthropic `thinking_delta`, and Gemini `thought: true` parts)
  - `delta`: `{ type: "delta", text }` (final assistant response tokens)
  - `notice`: `{ type: "notice", code: "CONTEXT_TRIMMED" | "IMAGES_AUTO_DESCRIBED", message, droppedCount? }`
  - `usage`: `{ type: "usage", inputTokens?, outputTokens? }`
  - `done`: `{ type: "done", finishReason: "stop" | "length" | "error" | "aborted" }`
  - `error`: `{ type: "error", code, message, retryable, partialText? }`
  - `ping`: `{ ts }` (every 15 seconds)
  - Multi-agent orchestration events (`mode !== 'single'`):
    - `plan`: `{ type: "plan", runId, mode, nodes: [{ id, title, agentId, dependsOn }] }`
    - `agent_start`: `{ type: "agent_start", runId, nodeId, agentId, role, modelId, keyId }`
    - `agent_delta`: `{ type: "agent_delta", runId, nodeId, agentId, text }`
    - `agent_done`: `{ type: "agent_done", runId, nodeId, agentId, modelId, keyId, inputHash, tokens, latencyMs, repaired, outcome, outputSummary, structuredOutput? }`
    - `agent_error`: `{ type: "agent_error", runId, nodeId, agentId, modelId, code, message, critical, latencyMs }`
    - `budget_update`: `{ type: "budget_update", runId, budget }`

---

## 4. `POST /api/title`
- **Rate limit**: Shares `RATE_LIMIT_RPM`.
- **Body**: `{ userText, assistantText?, preferredModelId? }`
- **Response (`200`)**: `{ title: string, fallback: boolean }`

---

## 5. Multi-Agent & Key Health Endpoints (`/api/agents/*`)
- `GET /api/agents` -> declarative agent definitions, defaults, kill switch status, and sanitized key health snapshot.
- `GET /api/agents/health` -> live key pool health states (`healthy`, `cooling-down`, `dead`, rolling error rate, cooldown remaining).
- `POST /api/agents/health/reset` -> `{ keyId? }` resets one key or all keys back to `healthy`.
- `POST /api/agents/kill-switch` -> `{ active: boolean, reason? }` activates/deactivates the Global Kill Switch and immediately aborts all in-flight runs when `active: true`.

<div align="center">

<img src="docs/assets/hero-banner.svg" alt="Claude Local Chat — Multi-Model &amp; Multi-Agent AI Workspace" width="100%" />

<br />

<h3>Localhost-Only &amp; Vercel-Ready Multi-Model Chat Workspace · 7-Mode DAG Orchestration · Warm Crystal Glass UI</h3>

<p>
  <a href="https://claude-local-chat.vercel.app"><img src="https://img.shields.io/badge/Live_Demo-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white" alt="Live Demo" /></a>
  <img src="https://img.shields.io/badge/React_19-Vite_8-61DAFB?style=for-the-badge&logo=react&logoColor=black" alt="React 19 + Vite 8" />
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Vitest-50%2F50_Passed-10B981?style=for-the-badge&logo=vitest&logoColor=white" alt="50/50 Tests Pass" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-F59E0B?style=for-the-badge" alt="MIT License" /></a>
</p>

</div>

---

# Claude Local — Localhost-Only Multi-Model & Multi-Agent Chat Workspace

A production-quality, localhost-only (`127.0.0.1`) & Vercel-ready web chat workspace inspired by Claude, Claude Code, ChatGPT, and Gemini. Chat with up to **4 LLM/multimodal APIs** (plus **2 image generation endpoints** via sandboxed agent tools), switch between single-model chat, custom-pair side-by-side Compare mode, and a **7-mode Multi-Agent DAG Orchestration Layer** (including **Deep Research** with SSRF-safe `web_search` & `fetch_url` tools), collaborate inside an interactive **Canvas & Multi-File ZIP Workspace** with live React JSX/TSX and Mermaid previews, organize chats inside **Projects + Knowledge Docs**, **Personas**, **Persistent Memory**, and **Slash Commands**, and keep 100% of your history locally in your browser with zero server-side database.

---

## Architecture Overview

```
+-------------------------------------------------------------------------+
| Browser (React 19 + Vite 8 + TypeScript + Tailwind CSS v4)              |
|                                                                         |
|  +------------------+   +-------------------+   +--------------------+  |
|  |  Sidebar & Projects |   | Message Stream UI |   | Canvas & Sandboxes |  |
|  |  Pinned, Date Groups|   | Agent Timeline +  |   | HTML, JSX/TSX,     |  |
|  |  Projects & Search  |   | Thinking + KaTeX  |   | Mermaid, SVG, Diff |  |
|  +--------+---------+   +---------+---------+   +---------+----------+  |
|           |                       |                       |             |
|           +-----------+-----------+-----------------------+             |
|                       |                                                 |
|            +----------v-----------+                                     |
|            | Browser Storage      |  <--> BroadcastChannel / storage    |
|            | IndexedDB + fallback |       (Multi-tab live sync)         |
|            | to localStorage      |                                     |
|            +----------+-----------+                                     |
+-----------------------|-------------------------------------------------+
                        |  POST /api/chat (SSE), POST /api/title,
                        |  GET /api/models, GET/POST /api/agents/*
                        v
+-------------------------------------------------------------------------+
| Localhost Server (127.0.0.1 ONLY · Node 24 · Express 5 · TypeScript)    |
|                                                                         |
|  1. Middleware: Request ID -> Helmet CSP -> Localhost Host/Origin/CORS  |
|                 -> In-Memory Rate Limiter (60 req/min)                  |
|                                                                         |
|  2. Orchestration & Pipeline (server/src/agents/ & server/src/core/):   |
|     - Modes: Single | Auto | Deep Research | Pipeline | Parallel DAG |   |
|              Debate | Writer-Critic                                     |
|     - KeyHealthRegistry (healthy/cooling-down/dead + opt-in pools)      |
|     - RunBudgetTracker + Global Kill Switch + AbortController cascade   |
|     - Schema Repair + ReAct Tool Loop (SSRF-safe web_search/fetch_url,  |
|       Flux image gen, calculator, json_validate)                        |
|                                                                         |
|  3. Provider Adapters (server/src/providers/):                          |
|     - modelA.ts  (default: Nemotron 3.5 Lightning 30B · OpenAI SSE)     |
|     - modelB.ts  (default: Nemotron 3 Ultra 550B · OpenAI SSE)          |
|     - modelC.ts  (default: Nemotron 3 Nano Omni 30B · Vision + Critic)  |
|     - modelD.ts  (default: NVIDIA Cosmos 3 Nano · Custom endpoint)      |
|     - formats/   (openai.ts, anthropic.ts, gemini.ts) + custom.ts       |
|     - mock.ts    (MOCK=1 streaming simulator with failure directives)   |
+-----------------------|-------------------------------------------------+
                        |  HTTPS (API keys kept strictly in server .env)
                        v
            Upstream AI Model & Image Gen APIs
```

See [/docs/ANALYSIS.md](docs/ANALYSIS.md), [/docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [/docs/DECISIONS.md](docs/DECISIONS.md), [/docs/API.md](docs/API.md), [/docs/SECURITY.md](docs/SECURITY.md), [/docs/TESTING.md](docs/TESTING.md), and [/docs/CHANGELOG.md](docs/CHANGELOG.md) for complete engineering documentation.

---

## API Slot Defaults & Strength Assignment

All model slots and keys are configured cleanly in `.env` (see `.env.example`):

- **`model-a` (`Fast Chat & Code`)**: `nvidia/nemotron-3.5-lightning-30b-a3b` (`openai` format, `131k` context, fastest chat/routing/coding)
- **`model-b` (`Deep Reasoning & Architect`)**: `nvidia/nemotron-3-ultra-550b-a55b` (`openai` format, `131k` context, deep system design & final synthesis)
- **`model-c` (`Vision & Review`)**: `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (`openai` format, **Vision enabled**, `131k` context, images/scanned PDFs & critique)
- **`model-d` (`Heavy Coding & Vision`)**: `nvidia/nemotron-3.5-super-vl-120b-a12b` (`openai` format, **Vision enabled**, `131k` context, 120B multimodal coding & reasoning)
- **`flux-klein` & `flux-dev` (Image Generation Tool Pool)**: `black-forest-labs/flux-3-image-klein` & `flux.1-dev` invoked exclusively via the allowlisted `generate_image` tool with automatic failover.

Any slot can also be pointed at **OpenAI**, **Anthropic**, **Gemini**, **Ollama/vLLM**, or a custom endpoint in `server/src/providers/custom.ts` by setting `MODEL_*_FORMAT` (`openai | anthropic | gemini | custom`).

---

## Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment (or use `MOCK=1`)

Copy `.env.example` to `.env` and fill in your API keys (`.env` is gitignored and never bundled into the client):

```bash
cp .env.example .env
```

To run **without real API keys** using the streaming mock provider:

```bash
# PowerShell
$env:MOCK="1"; npm run dev

# macOS / Linux (bash/zsh)
MOCK=1 npm run dev
```

### 3. Run in Development or Production

- **Development** (Express API on `127.0.0.1:3000` + Vite HMR on `127.0.0.1:5173`):
  ```bash
  npm run dev
  ```
- **Production** (Builds if needed and serves everything on one port, default `http://127.0.0.1:3000`):
  ```bash
  npm start
  ```
- **Vercel Serverless Deployment** (`vercel.json` + `api/index.mjs`):
  - Serves `web/dist` (plus strict CSP headers on `/` and `/artifact-sandbox.html`) via Vercel Edge CDN and routes `/api/*` through `api/index.mjs`.
  - Keep `.env` and `apis.txt` gitignored; set `MODEL_*_API_KEY` / `IMAGE_GEN_*_API_KEY` only inside Vercel Project Environment Variables.

---

## Scripts & Verification

```bash
npm run dev            # Run server + Vite dev client concurrently
npm run build          # Typecheck & build web/dist and server/dist
npm start              # Serve built app on 127.0.0.1:PORT (default 3000)
npm run lint           # Run ESLint across entire repo
npm run typecheck      # Run tsc --noEmit on server and web
npm test               # Run Vitest unit, security, and integration tests
npm run test:coverage  # Run Vitest with V8 code coverage report
npm run test:load      # Run 24-concurrent load smoke benchmark (MOCK=1)
npm run test:e2e       # Run Playwright Chromium E2E tests against prod server
npm run verify         # Single CI check: lint + typecheck + test + build
```

Keyboard & composer shortcuts:
- `Ctrl/Cmd + K` — Focus conversation search
- `Ctrl/Cmd + Shift + O` — Start a new chat
- `/` — Open Slash Command Palette (`/fast`, `/balanced`, `/deep`, `/single`, `/auto`, `/research`, `/pipeline`, `/parallel`, `/debate`, `/critic`, `/compare`, `/compact`, `/export`, `/plan`, `/build`, `/review`, `/debug`)
- `@` — Insert Context Mentions (`@web`, `@canvas`, `@multifile`, `@doc:...`)
- `Enter` / `Shift + Enter` — Send message / Insert newline
- `Esc` — Stop streaming (or close modal/artifact preview)

---

## How to Add Another Provider

1. Create an adapter in `server/src/providers/modelE.ts` implementing `ProviderAdapter` (`server/src/providers/types.ts`).
2. Add env parsing in `server/src/config.ts` and register it in `server/src/providers/index.ts`.
3. Optionally reference its model ID inside `preferredModels[]` in `server/src/agents/definitions.ts`.
4. Add placeholder variables to `.env.example`.

---

## Troubleshooting

- **`Port 3000 is already in use`**: Start on another port with `PORT=3001 npm start` (or set `PORT=3001` in `.env`).
- **Models appear disabled in the dropdown**: Ensure `.env` exists with `MODEL_*_API_KEY` set, or launch with `MOCK=1`.
- **Kill Switch active**: Open the **Agents** button in the top bar -> click **Kill Switch ACTIVE (Resume)** to re-enable multi-agent runs.
- **Playwright browsers missing**: Run `npx playwright install chromium`.

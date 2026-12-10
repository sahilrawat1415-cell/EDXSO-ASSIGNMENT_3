# Feature Audit, Live-vs-Mock Matrix, Security Audit & Cost Breakdown

## 1. Feature Audit: Original `OpenCrewBot` vs. `OpenCrewBot 2.0`

| Area | Original `OpenCrewBot` (`Studio1-OSS`) | `OpenCrewBot 2.0` (Extended) |
| --- | --- | --- |
| **Orchestration (Module A)** | `runtime.ts` disabled `submit_plan`, `task_*`, and `subagent`. `rooms.ts` only passed sequential chat catch-up via Jev/lead. | Full Chief of Staff (`orchestrator.ts`) with NL goal decomposition into parallel/dependent DAGs, progress streaming, failure handling, and deliverable consolidation across any domain. |
| **Dynamic Agent Creation (Module B)** | Manual form drawer (`BotForms.tsx`) only. | Natural-Language Agent Factory (`agent-factory.ts` + `/api/bots/generate`) generating full persona, model, skills, tools, permissions, memory, and output format immediately. |
| **Collaboration (Module C)** | Linear `@mention` handoff capped at depth 2. | Parallel + dependent room task execution, structured `CollaborationEvent` logs, anti-loop edge tracking, and mid-run interruption & adaptation (`interruptAndAdaptWorkflowRun`). |
| **Task Execution Engine (Module D)** | None (`sweepInterrupted` only stopped streaming chat rows). | SQLite-backed `WorkflowRun` & `ExecutionTask` engine (`executor.ts`) with Task IDs, dependencies, tools/model telemetry, inline SVG chart previews, 1-click evidence export, retries, hard `AbortController` timeouts, cancel, retry, and startup crash recovery. |
| **Persistent Memory (Module E)** | Per-bot `MEMORY.md` only (`data/workspaces/<botId>/MEMORY.md`). | Multi-scope `MEMORY.md` (`agent:*`, `room:*`, `project:*`) + SQLite provenance log (`what`, `when`, `by`, `why`) + secret redaction + Memory Manager UI. |
| **Skills & Tools (Module F)** | 5 boolean tool flags (`webSearch`, `memory`, `codeMode`, `browser`, `askUser`). | 8+ persisted Markdown/SQLite reusable skills (`skills.ts`) with dynamic loading + schema-adaptive CSV/XLSX `analyze_spreadsheet` (via zero-dependency `fflate`) & SVG `generate_chart`. |
| **Approvals & Security (Module G)** | 2 modes (`ask` \| `full`) inline in chat for browser/MCP only. | 3 modes (`ask`, `controlled`, `full`), `ControlledPolicy` limits, rich action previews, centralized Approval Centre, SQLite trigger-enforced append-only hash-chained `audit_logs`, stdio MCP approval guard, and strict non-execution on reject. |
| **Integrations (Module H)** | Composio + HTTP MCP only (unverified live in upstream README). | Live native adapters for GitHub REST, Gmail SMTP (`nodemailer`), Slack Web/Webhook, Notion API, Live Web Search (Wikipedia + DuckDuckGo Instant Answer JSON + HTTP page fetch), plus approval-gated HTTP/stdio MCP and Composio. |
| **Scheduled Workflows (Module I)** | Not implemented (listed in upstream "Extending it" roadmap). | Full interval & 5-field cron scheduler (`scheduler.ts`) with Run Now, Pause/Resume, failure tracking, and persisted run history. |
| **Multi-Model Intelligence (Module J)** | Hardcoded to `nebius/${holder.bot.model}` (`NEBIUS_API_KEY` only). | Multi-provider routing across Groq, OpenAI, Anthropic, Gemini, Nebius, OpenRouter, local Ollama (native `/api/chat` + GPU serialization + pre-grounded fallback), and Custom endpoints with task-complexity routing, editable UI fallback chains, and token/cost telemetry. |
| **UI Design System** | Dark chat-only shell. | Full **Genesis Design System** (`#FAFAFA` / `#FFFFFF` / `#6366F1` Indigo / General Sans + DM Sans + JetBrains Mono) covering all 12 required views + `⌘K` command search. |

---

## 2. Live vs. Mocked / Simulated Feature Matrix

Every live and simulated feature is explicitly badged in the UI (`LIVE` / `Local` / `Simulated`) and in API responses (`simulated: true | false`).

| Component / Integration | Current Status | Behavior & Requirements |
| --- | --- | --- |
| **Local Ollama LLM (`ollama/*`)** | **LIVE** (verified locally on `qwen3:4b`) | Automatically discovered via `http://127.0.0.1:11434/api/tags`; runs real local inference at `$0` API cost. |
| **Cloud LLMs (OpenAI, Anthropic, Gemini, Nebius, OpenRouter)** | **LIVE** when API key set | Configured via `.env` or server-only Credential Vault in **Models & Keys**. |
| **Scripted Mock Model (`mock/scripted`)** | **MOCK / SIMULATED** | Active only when explicitly chosen or when zero cloud keys and no local Ollama are available. Tagged `[SIMULATED MOCK MODE]`. |
| **GitHub Integration** | **LIVE** | `github_inspect_repo` & `github_read_file` run live against public GitHub REST API (`api.github.com`); add `GITHUB_TOKEN` for private repos & live `github_create_issue` (otherwise approval-gated dry-run). |
| **Web Search & Page Reader** | **LIVE** | Uses Tavily when `TAVILY_API_KEY` is set; otherwise runs Wikipedia Search API + DuckDuckGo Instant Answer JSON API + direct HTTP page fetch (`liveFetchWebPage`). |
| **Spreadsheet & Chart Engine (`fflate` + SVG)** | **LIVE** | Parses `.csv` and `.xlsx` files safely with decompression size caps, computes schema-adaptive KPIs, and writes SVG charts to `data/artifacts/`. |
| **Gmail / SMTP Email** | **LIVE** when `GMAIL_USER` + `GMAIL_APP_PASSWORD` set; otherwise **SIMULATED DRY-RUN** | `email_draft` writes real draft files locally; `email_send` passes Approval Centre first and logs live SMTP delivery or labeled dry-run. |
| **Slack & Notion Adapters** | **LIVE** when tokens set; otherwise **SIMULATED DRY-RUN** | `SLACK_BOT_TOKEN` / `SLACK_WEBHOOK_URL` and `NOTION_API_KEY` activate live API calls; without keys, approval-gated actions return `[SIMULATED DRY-RUN]`. |
| **Browserbase & Composio** | **LIVE** when keys set (`DISCONNECTED` otherwise) | Requires `BROWSERBASE_API_KEY` / `COMPOSIO_API_KEY`. |
| **MCP Servers (HTTP & Stdio)** | **LIVE** | Connects via `@mastra/mcp`. Stdio servers are strictly blocked until explicitly approved in Approval Centre. |

---

## 3. Dependency Vulnerability Audit & License Verification

### `pnpm audit` Remediation Summary
- **Replaced `exceljs` with `fflate` (`0.8.4`):** Eliminated `unzipper <=0.12.3` (high zip path traversal) and `uuid <11.1.1` plus 54 legacy packages.
- **Applied `pnpm-workspace.yaml` `overrides`:** Patched `cross-spawn` (critical Windows batch injection), `undici`, `hono`, `@hono/node-server`, `@modelcontextprotocol/*`, `lodash`, `ws`, `re2js`, `follow-redirects`, `basic-ftp`, `glob`, `minimatch`, `css-what`, and `zod`.
- **Remaining Advisories (`2 high`):** `extract-zip@<=2.0.1` via upstream `@mastra/agent-browser > agent-browser > webdriverio > @puppeteer/browsers` (`2.0.1` is currently the newest published version on npm; Browserbase CDP sessions do not invoke local `@puppeteer/browsers` archive extraction).

### License Audit
- **Base Repository (`OpenCrewBot`):** MIT License (`Copyright (c) 2026 Studio1HQ`) — preserved in `LICENSE`.
- **Added Dependencies:** `fflate` (`0.8.4`, MIT), `nodemailer` (`10.6.5`, MIT-0), `vitest` (`5.1.2`, devDependency, MIT).

### Runtime & Infrastructure Costs
- **Local Runtime (Next.js 16 + SQLite/libSQL + QuickJS + fflate + Nodemailer + Ollama):** **$0 / month**.
- **Optional Cloud LLMs (Per 1M tokens in/out):** `groq/llama-3.3-70b-versatile` (`$0.59 / $0.79`), `groq/llama-3.1-8b-instant` (`$0.05 / $0.08`), `openai/gpt-4o-mini` (`$0.15 / $0.60`), `google/gemini-2.5-flash` (`$0.15 / $0.60`), `anthropic/claude-sonnet-4-5` (`$3.00 / $15.00`), `MiniMaxAI/MiniMax-M3` (`$0.30 / $1.20`).

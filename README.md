---
title: OpenCrewBot 2.0
emoji: 🤖
colorFrom: indigo
colorTo: green
sdk: docker
app_port: 7860
short_description: Autonomous multi-agent AI workforce on Next.js & Mastra
---

# OpenCrewBot 2.0 — Autonomous AI Workforce

> Extended from the MIT-licensed [Studio1-OSS/OpenCrewBot](https://github.com/Studio1-OSS/OpenCrewBot) repository into an intelligent autonomous AI workforce operating system built on **Next.js 16**, **Mastra**, and **SQLite (libSQL)**.

**Recorded Demo Video:** https://drive.google.com/file/d/1rufB7Heim8t4NW0JXa2DxIFppNHPU5H3/view?usp=sharing  
**GitHub Repository:** https://github.com/sahilrawat1415-cell/EDXSO-ASSIGNMENT_3

---

## Key Capabilities (Modules A–J)

- **Module A — Intelligent Chief of Staff (`src/lib/server/orchestrator.ts`):** Decomposes natural-language goals for any business domain into parallel and dependent DAG subtasks (`planTasksWithChief`), monitors execution, handles failures, and consolidates verified outputs into one executive deliverable.
- **Module B — Dynamic Agent Factory (`src/lib/server/agent-factory.ts`):** Provisions complete agents from plain English (name, role, persona, model, skills, tools, memory, permissions, and expected output format) without editing source code.
- **Module C — Multi-Agent Collaboration (`src/lib/server/rooms.ts`, `orchestrator.ts`):** Supports parallel + sequential room collaboration, `CollaborationEvent` logs (`plan`, `delegate`, `research_share`, `challenge`, `verify`, `interrupt`, `recovery`), edge-cycle loop prevention, and mid-run interruption & adaptation (`interruptAndAdaptWorkflowRun`) both in **Tasks & History** and inline in **Chat & Rooms**.
- **Module D — Autonomous Task Execution Engine (`src/lib/server/executor.ts`):** Persists `WorkflowRun` and `ExecutionTask` records in SQLite with Task IDs, dependencies, tools/models tracking, retries with backoff, hard `AbortController` timeouts, cancel/retry/resume controls, 1-click Markdown evidence export, and startup crash recovery (`recoverInterruptedRunsOnBoot`).
- **Module E — Persistent Layered Memory + Provenance (`src/lib/server/memory-files.ts`):** Editable Markdown memory across `agent:<id>`, `room:<id>`, and `project:<id>` scopes with secret redaction and SQLite provenance (`what`, `when`, `by`, `why`).
- **Module F — Reusable Skills & Safe Spreadsheet Engine (`src/lib/server/skills.ts`, `spreadsheet.ts`):** 8+ built-in skills plus dynamic matching (`resolveDynamicSkills`), and schema-adaptive CSV/XLSX parsing (`fflate`, zero `unzipper`/`exceljs` CVEs) with deterministic KPIs and SVG charts.
- **Module G — 3-Level Permissions, Approval Blocking & Tamper-Evident Audit Log (`src/lib/server/security.ts`):** Enforces **Ask First**, **Controlled Access** (allowlists, call quotas, domain/repo restrictions, destructive blocks), and **Full Access**. Tool calls rejected in the Approval Centre return `{ executed: false, status: "rejected" }` without invoking the underlying action handler. Audit log rows are protected against SQL `UPDATE`/`DELETE` via SQLite `RAISE(ABORT)` triggers and linked by a SHA-256 hash chain (`verifyAuditChain()`). *(Note: SQLite triggers protect inside the database engine; local OS administrators with direct disk access can still replace the SQLite file.)*
- **Module H — Integrations & Stdio MCP Guard (`src/lib/server/integrations.ts`, `mcp-servers.ts`):** Live adapters for **GitHub**, **Web Search/Fetch**, **Gmail SMTP (`nodemailer`)**, **Slack**, **Notion**, **Composio**, and **HTTP/stdio MCP**. Adding a local `stdio` MCP server creates a high-risk pending `ApprovalRequest` and refuses to spawn local processes until explicitly approved in the Approval Centre (or `OPENCREWBOT_ALLOW_STDIO_MCP=true`).
- **Module I — Scheduled AI Workflows (`src/lib/server/scheduler.ts`):** Interval & 5-field cron engine with manual **Run Now**, **Pause/Resume**, failure counts, and run history.
- **Module J — Multi-Model Intelligence (`src/lib/server/models.ts`):** Multi-provider support across **Groq**, **OpenAI**, **Anthropic**, **Google Gemini**, **Nebius Token Factory**, **OpenRouter**, **local Ollama** (auto-discovered via native `/api/chat` with `think: false` synthesis, pre-grounded evidence, and single-GPU queue lock), and custom OpenAI-compatible endpoints, with task-complexity routing and user-editable cross-provider fallback chains in **Models & Keys**.

---

## Tested Environment

- **Operating System:** Windows 11 (`win32-x64`)
- **Runtime:** Node.js `v24.21.0`, `pnpm 11.21.0` (via `corepack`)
- **Verified Local LLM:** Ollama running at `http://127.0.0.1:11434` (`qwen3:4b`)
- **Security Posture:** Binds strictly to `127.0.0.1` (`src/proxy.ts` blocks non-localhost hosts and cross-origin browser calls). Because the app is single-owner with no user login, **never expose it to the public internet without adding authentication and a reverse proxy**.

---

## Local Setup & Run

```bash
pnpm install
cp .env.example .env   # Optional: add API keys (local Ollama works with zero keys)
pnpm dev
```
Open `http://127.0.0.1:3000`.

### Build, Lint & Test Verification
```bash
pnpm exec next typegen
pnpm exec tsc --noEmit
pnpm lint
pnpm test
pnpm build
```

### Hosting / Deployment Notes (Hugging Face Spaces & Docker)
Because OpenCrewBot uses local **SQLite (`libSQL`)**, disk-backed `MEMORY.md` files, long-lived **SSE streams**, and an in-process **cron scheduler**, deploy it to a persistent Docker container host (not stateless serverless platforms like Vercel):

#### Option 1 — Hugging Face Spaces (`sdk: docker`, 16 GB RAM, Port `7860`)
1. Create a Space on [Hugging Face New Space](https://huggingface.co/new-space) choosing **Docker → Blank** (this repository's `README.md` already includes the required YAML metadata header and non-root `UID 1000` [`Dockerfile`](Dockerfile) listening on `0.0.0.0:7860`).
2. Push this repository to your Space remote (`git remote add hf https://huggingface.co/spaces/<your-user>/<your-space> && git push hf main`) or sync via GitHub Actions.
3. Under **Space Settings → Variables and secrets**, add `GOOGLE_API_KEY` and/or `GROQ_API_KEY`, optional `TAVILY_API_KEY`, and optional `OPENCREWBOT_AUTH_PASSWORD`. *(If `OPENCREWBOT_AUTH_PASSWORD` is set, open the direct `https://<user>-<space>.hf.space` URL rather than the embedded iframe so the browser shows the HTTP Basic Auth prompt.)*
4. `src/proxy.ts` automatically trusts `SPACE_ID`, allowlists `SPACE_HOST`, and parses comma-separated `X-Forwarded-Host` headers behind Hugging Face's reverse proxy.

#### Option 2 — Render / Generic Docker
[`render.yaml`](render.yaml) is kept as an optional Blueprint template (`healthCheckPath: /api/health`, `$PORT` auto-detected by Next.js). Note that Render Free's 8 GB build limit / 512 MB runtime limit can fail during Next.js 16 Turbopack builds; building via CI/GHCR or using Hugging Face Spaces (16 GB RAM) avoids build OOMs.

---

## Automated Test Results (`pnpm test`)

Verified across **6 test files (18 tests total, 18 passed)** in isolated temporary SQLite/workspace directories:

- [`src/lib/server/__tests__/proxy.test.ts`](src/lib/server/__tests__/proxy.test.ts) (**3 tests**): Strict localhost host allowlist (`403` on unlisted `Host`), Hugging Face Spaces reverse-proxy trust (`SPACE_ID`, `SPACE_HOST`, comma-separated `X-Forwarded-Host`, matching `Origin`), and optional `OPENCREWBOT_AUTH_PASSWORD` HTTP Basic Auth (`401` when missing, `/api/health` exempted).
- [`src/lib/server/__tests__/security.test.ts`](src/lib/server/__tests__/security.test.ts) (**5 tests**): Ask First rejection guarantees 0 side-effect executions (`executed === false`); Ask First approval executes once; Controlled Access enforces allowlists, domains, repos, destructive flags, and call quotas; SQLite `BEFORE UPDATE`/`BEFORE DELETE` triggers block edits to `audit_logs` and `verifyAuditChain()` passes; stdio MCP servers stay blocked until approved.
- [`src/lib/server/__tests__/executor.test.ts`](src/lib/server/__tests__/executor.test.ts) (**3 tests**): Cycle sanitization (`sanitizeDag`); true concurrent execution timing proof (`< 340ms` for two `120ms` parallel roots + `120ms` join) + full non-MeetUniversity business orchestration (*AI Cold-Chain Logistics SaaS*); automatic retry, timeout isolation + downstream blocking, manual `retryRunTask`, `interruptAndAdaptWorkflowRun`, `recoverInterruptedRunsOnBoot`, and `cancelWorkflowRun`.
- [`src/lib/server/__tests__/memory.test.ts`](src/lib/server/__tests__/memory.test.ts) (**1 test**): Agent, room, and project `MEMORY.md` persistence, secret redaction, manual edit reflection in prompts, and provenance tracking.
- [`src/lib/server/__tests__/skills-data-factory.test.ts`](src/lib/server/__tests__/skills-data-factory.test.ts) (**3 tests**): 8+ skills & dynamic matching; NL Agent Factory creating a Healthcare Clinic agent; safe CSV (`meetuniversity_sales_sample.csv`) and arbitrary third-party `.xlsx` (`dental_clinics.xlsx`) parsing via `fflate` + SVG chart generation.
- [`src/lib/server/__tests__/integrations-scheduler.test.ts`](src/lib/server/__tests__/integrations-scheduler.test.ts) (**3 tests**): Live public GitHub API inspection (`Studio1-OSS/OpenCrewBot`), live keyless web search (Wikipedia + DuckDuckGo Instant Answer JSON) and live `https://www.meetuniversity.com/` page extraction, cron/interval scheduler execution + failure tracking, and Ollama / explicit mock model resolution.

---

## Business Demonstrations (Any Domain + MeetUniversity Section 4 Presets)

OpenCrewBot 2.0 works out of the box for **any business prompt or uploaded `.csv`/`.xlsx` dataset**, and includes optional **MeetUniversity** workspace presets for the 7 Section 4 demonstrations:

1. **Market Intelligence:** Dispatch the Demo 1 preset (or any new company) in **Workspace** or **Market Intelligence** room.
2. **Marketing Campaign:** Dispatch the Demo 2 Class 11 *Aspirations* campaign prompt.
3. **Business Analysis:** Analyze `meetuniversity_sales_sample.csv` or upload any custom `.csv`/`.xlsx` in **Skills & Data** / chat (`analyze_spreadsheet`).
4. **Development Team:** Run the Demo 4 prompt to inspect `Studio1-OSS/OpenCrewBot` (or any public/private GitHub repo) and review proposed issues in **Approvals**.
5. **Autonomous Routine:** Open **Schedules** → trigger **Run Now** or enable *MeetUniversity Weekly Competitor Monitor*.
6. **Memory Persistence & Correction:** Teach an agent a preference → restart the server → edit `MEMORY.md` in **Memory** → verify adaptation.
7. **Human Intervention:** Ask an agent to send an email or register a stdio MCP server → click **Reject (Block)** in **Approvals** → verify `executed = NO` in the Audit Log.

---

## Known Limitations & Dependency Audit Notes

1. **In-Process Scheduler:** Schedules persist in SQLite, but background triggers fire only while the Node.js server process is running (`pnpm dev` or `pnpm start`).
2. **Keyless Web Search Scope:** Without `TAVILY_API_KEY`, `web_search` uses the Wikipedia Search API and DuckDuckGo Instant Answer JSON API (avoiding fragile HTML scraping/anti-bot pages), alongside direct `read_page` HTTP extraction. Set `TAVILY_API_KEY` for broad commercial search coverage.
3. **Small Local Model Behavior (`ollama/qwen3:4b`):** OpenCrewBot uses Ollama's native `/api/chat` (`think: false`), pre-fetches live web/data evidence before local inference, serializes single-GPU access via `withOllamaLock`, and trims drafting preambles automatically to ensure fast, reliable offline/fallback execution.
4. **Remaining Upstream Dependency Advisory (`pnpm audit`):** `exceljs` (`unzipper`) was replaced with zero-dependency `fflate`, and `pnpm-workspace.yaml` overrides patch `cross-spawn` (critical), `undici`, `hono`, `lodash`, `glob`, `minimatch`, `ws`, `follow-redirects`, `re2js`, `basic-ftp`, and `@modelcontextprotocol/*` (reducing `pnpm audit` from **48 advisories down to 2**). The 2 remaining high advisories belong to `extract-zip@2.0.1` inside upstream `@mastra/agent-browser > @puppeteer/browsers` (`2.0.1` is the latest published version on npm; Browserbase sessions do not invoke local `@puppeteer/browsers` extraction).
5. **Single-Owner Local Security:** No built-in multi-user authentication; always keep bound to `127.0.0.1`.

---

## Troubleshooting

- **`pnpm` not recognized on Windows:** Run `corepack enable` or prefix commands with `corepack pnpm ...`.
- **TypeScript complains about `RouteContext` on clean clone:** Run `pnpm exec next typegen` before `pnpm exec tsc --noEmit`.
- **Keyless web search returns narrow results:** Set `TAVILY_API_KEY` in `.env` or **Models & Keys** for full commercial web indexing.
- **Stdio MCP test fails with "awaiting approval":** Open the **Approvals** tab and approve the `mcp_stdio_register` request before testing/running local MCP commands.
- **Interrupted workflow after restart:** Open **Tasks & History**, select the `"interrupted"` run, and click **Resume**.

---

## Documentation & Attribution
- [System Architecture](docs/ARCHITECTURE.md)
- [Feature Audit, Live vs. Mock Matrix & Cost Breakdown](docs/FEATURE_AUDIT.md)
- [MIT License](LICENSE) (`Copyright (c) 2026 Studio1HQ` — preserved with OpenCrewBot 2.0 extensions for EDXSO AI Engineer Intern Assignment 3).

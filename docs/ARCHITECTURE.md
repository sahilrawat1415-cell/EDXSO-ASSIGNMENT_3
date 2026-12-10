# OpenCrewBot 2.0 — System Architecture

OpenCrewBot 2.0 extends the original Studio1-OSS `OpenCrewBot` Next.js + Mastra foundation into an autonomous AI workforce operating system.

## High-Level Architecture

```mermaid
flowchart TD
    UI["Genesis Editorial UI (12 Views, SSE Client Store)"] -->|REST + SSE| API["Next.js 16 App Router API (/api/*)"]
    API --> Service["Service & Boot Layer (service.ts)"]
    API --> Factory["NL Agent Factory (agent-factory.ts)"]
    API --> Scheduler["Scheduled Workflows (scheduler.ts)"]
    Service --> Rooms["Room Router (rooms.ts)"]
    Rooms -->|Complex Goal| Chief["Chief of Staff Orchestrator (orchestrator.ts)"]
    Rooms -->|Direct / @mention| Runtime["Mastra AgentController Runtime (runtime.ts)"]
    Chief --> Executor["DAG Execution Engine (executor.ts)"]
    Executor -->|Parallel & Dependent Tasks| Runtime
    Runtime --> Models["Multi-Model Router (models.ts)"]
    Models --> Providers["OpenAI / Anthropic / Gemini / Nebius / OpenRouter / Ollama / Mock"]
    Runtime --> Skills["Dynamic Skills & Tools (skills.ts, tools.ts, spreadsheet.ts)"]
    Runtime --> Security["3-Level Approval & Audit Guard (security.ts)"]
    Security --> Integrations["GitHub / Gmail / Slack / Notion / Web / Composio / MCP"]
    Runtime --> Memory["Layered Markdown Memory + Provenance (memory-files.ts)"]
    Executor --> SQLite["SQLite via libSQL (opencrewbot.db + mastra.db)"]
```

## Core Subsystems

### 1. Intelligent Chief of Staff & DAG Execution (`orchestrator.ts`, `executor.ts`)
- **Decomposition:** Complex user instructions in `chief_of_staff` or `auto` rooms are analyzed against the active workforce roster, skills, and shared project memory to build a directed acyclic graph (`WorkflowRun` + `ExecutionTask[]`).
- **Cycle Protection:** `sanitizeDag()` prunes invalid references and applies Kahn's topological sort to guarantee acyclic execution.
- **Parallel & Dependent Execution:** Independent tasks (`dependsOn: []`) execute concurrently (`Promise.all`), while downstream tasks receive verified upstream outputs.
- **Reliability & Recovery:** Supports configurable retries with backoff, per-task timeouts (`timeoutMs`), mid-run interruption & dynamic replanning (`interruptAndAdaptWorkflowRun()`), manual task retry (`retryRunTask()`), and startup crash recovery (`recoverInterruptedRunsOnBoot()`).

### 2. Multi-Agent Collaboration (`rooms.ts`, `orchestrator.ts`)
- Rooms support `chief_of_staff`, `auto` (Jev router + smart complexity routing), `lead`, and `everyone` modes.
- Structured `CollaborationEvent` records (`plan`, `delegate`, `research_share`, `challenge`, `verify`, `interrupt`, `recovery`) are stored on each run and streamed live over SSE.
- Infinite delegation loops are prevented via visited `(botId -> nextBotId)` edge tracking and `maxHandoffs` limits.

### 3. Persistent Layered Memory & Provenance (`memory-files.ts`, `db.ts`)
- **Three Scopes:**
  - Individual agent memory: `data/workspaces/<botId>/MEMORY.md`
  - Shared room memory: `data/rooms/<roomId>/MEMORY.md`
  - Shared project memory: `data/projects/<projectId>/MEMORY.md`
- **Secret Redaction:** Regex filters scrub API keys, tokens, private keys, and passwords before writing to disk.
- **Provenance:** Every `add`, `edit`, and `manual_edit` operation writes `{ scope, section, what, when, by, why, action }` to SQLite `memory_provenance`.

### 4. Dynamic Agent Creation (`agent-factory.ts`)
- Accepts natural-language descriptions and generates a complete `BotInput` specification (name, role, handle, instructions, model, fallbacks, skills, tools, permissions, expected output format) plus initial `MEMORY.md` entry, persisted to SQLite without editing source code.

### 5. Reusable Skills & Safe Data Analysis (`skills.ts`, `tools.ts`, `spreadsheet.ts`)
- 8+ built-in skills (`market-research`, `competitor-analysis`, `financial-modelling`, `presentation-creation`, `email-drafting`, `code-review`, `data-analysis`, `lead-generation`) stored in `data/skills/*.md` and SQLite.
- `resolveDynamicSkills()` injects matching skill protocols into prompts at runtime.
- `spreadsheet.ts` uses zero-dependency `fflate` (bounded ZIP/XML extraction with decompression caps—no `exceljs`/`unzipper`) and an RFC-4180 CSV parser for schema-adaptive KPI calculations, funnel bottleneck identification, and SVG bar chart generation (`data/artifacts/*.svg`).

### 6. Security, 3-Level Permissions, Stdio MCP Guard & Append-Only Audit Log (`security.ts`, `mcp-servers.ts`)
- **Ask First (`ask`):** All external write/send/browser-mutate actions suspend behind a persisted `ApprovalRequest` preview until human approval or rejection.
- **Controlled Access (`controlled`):** Pre-approved safe/read tools execute autonomously within `maxExternalCallsPerRun`, domain/repo allowlists, and `blockDestructive`; out-of-policy calls escalate to approval.
- **Full Access (`full`):** Permitted tools execute autonomously while still logged.
- **Stdio MCP Approval Guard:** Local `stdio` MCP commands are blocked at registration (`approved: false`) until explicitly approved in the Approval Centre (or `OPENCREWBOT_ALLOW_STDIO_MCP=true`).
- **Non-Execution Guarantee & Tamper-Evident Audit Log:** Rejected requests resolve `{ executed: false, status: "rejected" }` without invoking the underlying handler. `audit_logs` is enforced append-only in SQLite via `BEFORE UPDATE` / `BEFORE DELETE` triggers and SHA-256 hash-chained (`verifyAuditChain()`).

### 7. Multi-Model Intelligence (`models.ts`)
- Supports **OpenAI**, **Anthropic**, **Google Gemini**, **Nebius Token Factory**, **OpenRouter**, **local Ollama** (auto-discovered at `OLLAMA_BASE_URL/api/tags`), **Custom OpenAI-compatible** endpoints, and an explicit **Scripted Mock** mode.
- Supports task-complexity routing (`fast`, `balanced`, `reasoning`, `code`), ordered fallback model chains per agent, and token/cost telemetry.

### 8. Scheduled Workflows (`scheduler.ts`)
- In-process scheduler checks enabled schedules every 20 seconds for interval presets (`1m`, `5m`, `15m`, `hourly`, `daily`, `weekly`) and 5-field cron expressions.
- Supports manual `Run Now`, pause/resume, failure counts, error reporting, and persisted `ScheduleRun` history.

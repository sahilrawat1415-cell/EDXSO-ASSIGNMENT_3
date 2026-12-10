// Tools available to each agent based on its configuration, skills, and context.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolsInput } from "@mastra/core/agent";
import { createTool, createCodeMode } from "@mastra/core/tools";
import type { ToolCategory } from "@mastra/core/agent-controller";
import { QuickJsCodeModeTransport } from "@mastra/quickjs";
import { z } from "zod";
import type { Bot, ConversationId, MemoryScope, Source, TaskComplexity } from "@/lib/shared/types";
import { ARTIFACTS_DIR } from "./config";
import { mcpServerNames } from "./connectors";
import {
  getIntegrationCredentials,
  githubCreateIssue,
  githubInspectRepo,
  githubReadFile,
  liveDuckDuckGoSearch,
  liveFetchWebPage,
  notionCreatePage,
  notionSearch,
  sendEmailAction,
  slackSendMessage,
} from "./integrations";
import { appendScopedMemory, editScopedMemory, readScopedMemory } from "./memory-files";
import { analyzeSalesSpreadsheet, generateSvgBarChart, listArtifactFiles } from "./spreadsheet";

export const CODE_MODE_TOOL = "execute_typescript";

export interface ToolBuildContext {
  conversationId?: ConversationId;
  runId?: string;
  taskId?: string;
  roomId?: string;
  projectId?: string;
  complexity?: TaskComplexity;
  taskHint?: string;
  disableCodeMode?: boolean;
  disableTools?: boolean;
}

function memoryTools(bot: Bot, ctx?: ToolBuildContext): ToolsInput {
  return {
    memory_add: createTool({
      id: "memory_add",
      description:
        "Save one durable fact to MEMORY.md (agent, room, or project scope) with a clear `why` provenance reason. One short line per call.",
      inputSchema: z.object({
        note: z.string().min(1).describe("The fact or preference to remember."),
        section: z.string().optional().describe("Heading e.g. 'User Preferences', 'Key Decisions', 'Projects'."),
        scope: z.enum(["agent", "room", "project"]).optional().describe("Defaults to 'agent'. Use 'room' or 'project' for shared team facts."),
        why: z.string().optional().describe("Why this is being remembered (provenance)."),
      }),
      execute: async ({ note, section, scope = "agent", why }) => {
        let target: MemoryScope = `agent:${bot.id}`;
        if (scope === "room" && ctx?.roomId) target = `room:${ctx.roomId}`;
        if (scope === "project" && (ctx?.projectId || ctx?.roomId)) target = `project:${ctx.projectId || ctx.roomId}`;
        appendScopedMemory(target, note, section || "Notes", {
          by: `${bot.name} (@${bot.handle})`,
          why: why || (ctx?.taskId ? `Task ${ctx.taskId}` : "Conversation note"),
        });
        return { saved: true, scope: target };
      },
    }),
    memory_edit: createTool({
      id: "memory_edit",
      description: "Fix or remove a line in MEMORY.md. `find` must match existing text exactly once; empty `replace` deletes it.",
      inputSchema: z.object({
        find: z.string().min(1),
        replace: z.string(),
        scope: z.enum(["agent", "room", "project"]).optional(),
        why: z.string().optional(),
      }),
      execute: async ({ find, replace, scope = "agent", why }) => {
        let target: MemoryScope = `agent:${bot.id}`;
        if (scope === "room" && ctx?.roomId) target = `room:${ctx.roomId}`;
        if (scope === "project" && (ctx?.projectId || ctx?.roomId)) target = `project:${ctx.projectId || ctx.roomId}`;
        return editScopedMemory(target, find, replace, {
          by: `${bot.name} (@${bot.handle})`,
          why: why || "Updated memory record",
        });
      },
    }),
    memory_read: createTool({
      id: "memory_read",
      description: "Read full contents of agent, room, or project MEMORY.md.",
      inputSchema: z.object({
        scope: z.enum(["agent", "room", "project"]).optional(),
      }),
      execute: async ({ scope = "agent" }) => {
        let target: MemoryScope = `agent:${bot.id}`;
        if (scope === "room" && ctx?.roomId) target = `room:${ctx.roomId}`;
        if (scope === "project" && (ctx?.projectId || ctx?.roomId)) target = `project:${ctx.projectId || ctx.roomId}`;
        return { scope: target, content: readScopedMemory(target) };
      },
    }),
  };
}

function webTools(tavilyKey?: string): ToolsInput {
  if (tavilyKey) {
    return {
      web_search: createTool({
        id: "web_search",
        description: "Search the live web via Tavily. Returns verified URLs, titles, synthesized answer, and concise page snippets.",
        inputSchema: z.object({
          query: z.string().min(2).describe("Focused search query"),
        }),
        execute: async ({ query }) => {
          const capped = 5;
          const res = await fetch("https://api.tavily.com/search", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              api_key: tavilyKey,
              query,
              max_results: capped,
              search_depth: "basic",
              include_answer: true,
            }),
            signal: AbortSignal.timeout(15_000),
          });
          if (!res.ok) {
            return liveDuckDuckGoSearch(query, capped);
          }
          const data = (await res.json()) as {
            answer?: string;
            results?: Array<{ title?: string; url?: string; content?: string; score?: number }>;
          };
          return {
            live: true,
            provider: "tavily",
            answer: data.answer ? String(data.answer).slice(0, 500) : undefined,
            results: (data.results ?? []).slice(0, capped).map((r) => ({
              title: r.title || r.url || "Untitled",
              url: r.url || "",
              snippet: String(r.content || "").slice(0, 260),
              score: r.score,
            })),
          };
        },
      }),
      read_page: createTool({
        id: "read_page",
        description: "Extract clean readable text from a live webpage URL using Tavily (with direct HTTP fallback).",
        inputSchema: z.object({
          url: z.string().url().describe("Exact https:// webpage URL to read"),
        }),
        execute: async ({ url }) => {
          try {
            const res = await fetch("https://api.tavily.com/extract", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ api_key: tavilyKey, urls: [url] }),
              signal: AbortSignal.timeout(15_000),
            });
            if (res.ok) {
              const data = (await res.json()) as { results?: Array<{ url?: string; raw_content?: string }> };
              const first = data.results?.[0];
              if (first?.raw_content && first.raw_content.trim().length > 40) {
                return {
                  live: true,
                  provider: "tavily",
                  url: first.url || url,
                  text: first.raw_content.trim().slice(0, 2500),
                };
              }
            }
          } catch {
            // Fall through to clean HTTP fetch
          }
          return liveFetchWebPage(url);
        },
      }),
      crawl_site: createTool({
        id: "crawl_site",
        description: "Crawl up to 4 key pages on a target website URL to inspect products, pricing, and positioning.",
        inputSchema: z.object({
          url: z.string().url(),
          instructions: z.string().optional(),
          limit: z.number().min(1).max(4).optional(),
        }),
        execute: async ({ url, instructions, limit = 3 }) => {
          const capped = Math.min(4, Math.max(1, limit));
          const res = await fetch("https://api.tavily.com/crawl", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              api_key: tavilyKey,
              url,
              instructions: instructions || "Extract core product offerings, pricing, target audience, and contact info.",
              limit: capped,
              max_depth: 2,
            }),
            signal: AbortSignal.timeout(20_000),
          });
          if (!res.ok) return liveFetchWebPage(url);
          const data = (await res.json()) as { results?: Array<{ url?: string; raw_content?: string }> };
          return {
            live: true,
            provider: "tavily",
            results: (data.results ?? []).slice(0, capped).map((r) => ({
              url: r.url || url,
              snippet: String(r.raw_content || "").slice(0, 600),
            })),
          };
        },
      }),
    };
  }
  return {
    web_search: createTool({
      id: "web_search",
      description: "Search the live web for up-to-date facts, competitors, pricing, and articles. Returns titles, URLs, and snippets.",
      inputSchema: z.object({
        query: z.string().min(2).describe("Focused search query"),
      }),
      execute: async ({ query }) => liveDuckDuckGoSearch(query, 5),
    }),
    read_page: createTool({
      id: "read_page",
      description: "Fetch and extract readable plain text from a live https:// webpage URL.",
      inputSchema: z.object({
        url: z.string().url(),
      }),
      execute: async ({ url }) => liveFetchWebPage(url),
    }),
  };
}

function dataAndFileTools(): ToolsInput {
  return {
    analyze_spreadsheet: createTool({
      id: "analyze_spreadsheet",
      description:
        "Parse a CSV or XLSX spreadsheet from workspace artifacts (defaults to 'meetuniversity_sales_sample.csv'), calculate exact totals, conversion rates, segment revenue, bottlenecks, and generate SVG charts.",
      inputSchema: z.object({
        filename: z.string().optional().describe("Filename inside data/artifacts, e.g. meetuniversity_sales_sample.csv"),
      }),
      execute: async ({ filename }) => analyzeSalesSpreadsheet(filename || undefined),
    }),
    generate_chart: createTool({
      id: "generate_chart",
      description: "Generate a clean SVG bar chart in data/artifacts from numeric label/value pairs.",
      inputSchema: z.object({
        title: z.string(),
        filename: z.string(),
        items: z.array(z.object({ label: z.string(), value: z.number(), formatted: z.string() })).min(1),
      }),
      execute: async ({ title, filename, items }) => {
        const savedAs = generateSvgBarChart(title, items, filename.endsWith(".svg") ? filename : `${filename}.svg`);
        return { savedAs, url: `/api/files/${encodeURIComponent(savedAs)}` };
      },
    }),
    list_artifacts: createTool({
      id: "list_artifacts",
      description: "List uploaded or generated files (CSV, XLSX, SVG charts, drafts, reports) in data/artifacts.",
      inputSchema: z.object({}),
      execute: async () => ({ files: listArtifactFiles() }),
    }),
    read_artifact: createTool({
      id: "read_artifact",
      description: "Read a saved report, draft, or CSV file from data/artifacts.",
      inputSchema: z.object({ filename: z.string().min(1) }),
      execute: async ({ filename }) => {
        const safe = filename.replace(/[^a-zA-Z0-9._-]/g, "");
        if (!safe) throw new Error("Provide a valid filename.");
        const target = join(ARTIFACTS_DIR, safe);
        if (!existsSync(target)) throw new Error(`File '${safe}' not found in artifacts.`);
        return { filename: safe, content: readFileSync(target, "utf8").slice(0, 3500) };
      },
    }),
    write_artifact: createTool({
      id: "write_artifact",
      description: "Save a deliverable file (Markdown report, content calendar CSV, campaign brief, deck) to workspace artifacts.",
      inputSchema: z.object({
        filename: z.string().min(1),
        content: z.string().min(1),
      }),
      execute: async ({ filename, content }) => {
        const safe = filename.replace(/[^a-zA-Z0-9._-]/g, "");
        if (!safe) throw new Error("Provide a valid filename.");
        writeFileSync(join(ARTIFACTS_DIR, safe), content, "utf8");
        return { savedAs: safe, bytes: Buffer.byteLength(content), url: `/api/files/${encodeURIComponent(safe)}` };
      },
    }),
  };
}

function nativeIntegrationTools(bot: Bot, ctx?: ToolBuildContext): ToolsInput {
  const execCtx = { bot, conversationId: ctx?.conversationId, runId: ctx?.runId, taskId: ctx?.taskId };
  return {
    github_inspect_repo: createTool({
      id: "github_inspect_repo",
      description: "Inspect a GitHub repository (owner/name): metadata, file tree, open issues.",
      inputSchema: z.object({ repo: z.string().describe("Repository in owner/name format or GitHub URL") }),
      execute: async ({ repo }) => githubInspectRepo(repo),
    }),
    github_read_file: createTool({
      id: "github_read_file",
      description: "Read a source file from a GitHub repository.",
      inputSchema: z.object({ repo: z.string(), path: z.string() }),
      execute: async ({ repo, path }) => githubReadFile(repo, path),
    }),
    github_create_issue: createTool({
      id: "github_create_issue",
      description: "Create a GitHub issue in a repository (gated by human approval policy).",
      inputSchema: z.object({ repo: z.string(), title: z.string(), body: z.string() }),
      execute: async (params) => githubCreateIssue(execCtx, params),
    }),
    slack_send_message: createTool({
      id: "slack_send_message",
      description: "Post a message to a Slack channel (gated by human approval policy).",
      inputSchema: z.object({ channel: z.string(), text: z.string() }),
      execute: async (params) => slackSendMessage(execCtx, params),
    }),
    notion_search: createTool({
      id: "notion_search",
      description: "Search Notion pages and databases.",
      inputSchema: z.object({ query: z.string() }),
      execute: async ({ query }) => notionSearch(query),
    }),
    notion_create_page: createTool({
      id: "notion_create_page",
      description: "Create a Notion page under a parent page ID (gated by human approval policy).",
      inputSchema: z.object({ parentPageId: z.string(), title: z.string(), content: z.string() }),
      execute: async (params) => notionCreatePage(execCtx, params),
    }),
    email_draft: createTool({
      id: "email_draft",
      description: "Save a safe email draft locally without sending externally.",
      inputSchema: z.object({ to: z.string(), subject: z.string(), body: z.string() }),
      execute: async ({ to, subject, body }) => {
        const safe = `draft_${Date.now()}.txt`;
        writeFileSync(join(ARTIFACTS_DIR, safe), `To: ${to}\nSubject: ${subject}\n\n${body}`, "utf8");
        return { drafted: true, file: safe };
      },
    }),
    email_send: createTool({
      id: "email_send",
      description: "Send an external email via Gmail/SMTP (ALWAYS gated by human approval unless Full Access).",
      inputSchema: z.object({ to: z.string(), subject: z.string(), body: z.string() }),
      execute: async (params) => sendEmailAction(execCtx, params),
    }),
  };
}

export interface BotToolset {
  tools: ToolsInput;
  instructions: string[];
  capabilities: string[];
}

/** Decide whether a bot should get live web search tools, including dynamic fallback for web-research DAG tasks. */
export function taskNeedsWebSearch(bot: Bot, taskHint?: string, hasTaskId = false): boolean {
  if (bot.tools.webSearch) return true;
  if (!hasTaskId || !taskHint) return false;
  return (
    /\b(research|market|competitor|pricing|company|vendor|ecosystem|lock-in|url|cite|contrast|compare)\b/i.test(taskHint) &&
    !/\b(csv|xlsx|excel|spreadsheet)\b/i.test(taskHint)
  );
}

export async function buildTools(bot: Bot, ctx?: ToolBuildContext): Promise<BotToolset> {
  const creds = await getIntegrationCredentials();
  const tools: ToolsInput = {};
  const instructions: string[] = [];
  const capabilities: string[] = [];

  if (ctx?.disableTools) {
    return { tools, instructions, capabilities };
  }

  if (taskNeedsWebSearch(bot, ctx?.taskHint, Boolean(ctx?.taskId))) {
    const wt = webTools(creds.tavilyKey);
    if (ctx?.taskHint && !/\bcrawl\b/i.test(ctx.taskHint) && "crawl_site" in wt) {
      delete (wt as Record<string, unknown>).crawl_site;
    }
    Object.assign(tools, wt);
    capabilities.push(
      creds.tavilyKey
        ? "Search the live web (web_search) and read pages (read_page) via Tavily. Always cite URLs."
        : "Search the live web (web_search) and fetch pages (read_page) over HTTP. Always cite exact URLs.",
    );
  }
  if (bot.tools.memory) {
    Object.assign(tools, memoryTools(bot, ctx));
    capabilities.push("Read and update persistent Markdown memory (memory_read, memory_add, memory_edit) across agent, room, and project scopes.");
  }
  if (
    (bot.tools.dataAnalysis || bot.skills.includes("data-analysis") || bot.skills.includes("financial-modelling")) &&
    (!ctx?.taskHint ||
      bot.skills.includes("data-analysis") ||
      /\b(csv|xlsx|excel|spreadsheet|chart|funnel|sales|revenue|cac|ltv)\b/i.test(ctx.taskHint))
  ) {
    Object.assign(tools, dataAndFileTools());
    capabilities.push(
      "List/read artifacts (list_artifacts, read_artifact), parse CSV/XLSX spreadsheets (analyze_spreadsheet), compute funnel/revenue metrics, generate SVG charts (generate_chart), and save artifacts (write_artifact).",
    );
  } else if (bot.tools.files && (!ctx?.taskHint || /\b(file|artifact|chart|draft|report|calendar|save)\b/i.test(ctx.taskHint))) {
    const df = dataAndFileTools();
    tools.list_artifacts = df.list_artifacts;
    tools.read_artifact = df.read_artifact;
    tools.write_artifact = df.write_artifact;
    capabilities.push("List, read, and write deliverable files in workspace artifacts (list_artifacts, read_artifact, write_artifact).");
  }

  // Expose native integration tools to bots with relevant skills or connections (all write actions enforce security.ts gates!)
  const enabledConns = new Set(bot.connections);
  const allNative = nativeIntegrationTools(bot, ctx);
  const hint = ctx?.taskHint;
  const needsGithub =
    (enabledConns.has("native:github") || bot.skills.includes("code-review") || bot.isChiefOfStaff || bot.title.toLowerCase().includes("engineer")) &&
    (!hint || /\b(github|repo|repository|code|issue|pull|commit|bug)\b/i.test(hint));
  const needsEmail =
    (enabledConns.has("native:gmail") || bot.skills.includes("email-drafting") || bot.skills.includes("lead-generation") || bot.isChiefOfStaff) &&
    (!hint || /\b(email|gmail|outreach|campaign|draft|mail)\b/i.test(hint));
  const needsSlack = (enabledConns.has("native:slack") || bot.isChiefOfStaff) && (!hint || /\bslack\b/i.test(hint));
  const needsNotion = (enabledConns.has("native:notion") || bot.isChiefOfStaff) && (!hint || /\bnotion\b/i.test(hint));

  if (needsGithub) {
    tools.github_inspect_repo = allNative.github_inspect_repo;
    tools.github_read_file = allNative.github_read_file;
    tools.github_create_issue = allNative.github_create_issue;
    capabilities.push("Inspect GitHub repositories & files (github_inspect_repo, github_read_file) and propose issues (github_create_issue, approval-gated).");
  }
  if (needsEmail) {
    tools.email_draft = allNative.email_draft;
    tools.email_send = allNative.email_send;
    capabilities.push("Draft emails locally (email_draft) or send via Gmail/SMTP (email_send, requires human approval).");
  }
  if (needsSlack) {
    tools.slack_send_message = allNative.slack_send_message;
    capabilities.push("Post Slack messages (slack_send_message, requires human approval).");
  }
  if (needsNotion) {
    tools.notion_search = allNative.notion_search;
    tools.notion_create_page = allNative.notion_create_page;
    capabilities.push("Search Notion (notion_search) and create pages (notion_create_page, requires human approval).");
  }

  const wantsCodeMode = !ctx?.disableCodeMode && bot.tools.codeMode && (!ctx?.taskHint || ctx.complexity === "code");

  if (wantsCodeMode) {
    const reachable = { ...tools };
    const codeMode = createCodeMode({ tools: reachable, timeout: 60_000 }, new QuickJsCodeModeTransport({ memoryLimitMb: 128 }));
    tools[CODE_MODE_TOOL] = codeMode.tool;
    instructions.push(codeMode.instructions);
    capabilities.push(`Run deterministic TypeScript in a QuickJS sandbox (${CODE_MODE_TOOL}) for calculations and multi-tool aggregation.`);
  }
  if (bot.tools.browser && creds.browserbaseKey) {
    capabilities.push("Drive a cloud browser (browser_goto, browser_snapshot) for interactive pages.");
  }

  return { tools, instructions, capabilities };
}

const READ_ONLY_VERB = /^(get|list|search|read|fetch|find|view|show|describe|lookup|query|inspect)(_|$)/;

export function toolCategory(toolName: string): ToolCategory | null {
  if (
    [
      "web_search",
      "read_page",
      "crawl_site",
      "ask_user",
      CODE_MODE_TOOL,
      "analyze_spreadsheet",
      "generate_chart",
      "list_artifacts",
      "read_artifact",
      "github_inspect_repo",
      "github_read_file",
      "notion_search",
      "memory_read",
      "email_draft",
    ].includes(toolName)
  ) {
    return "read";
  }
  if (["write_artifact"].includes(toolName) || toolName.startsWith("memory_")) return "edit";
  if (["github_create_issue", "slack_send_message", "notion_create_page", "email_send"].includes(toolName)) {
    // Handled natively by gateExternalAction inside the tool execute() with rich ApprovalRequest + audit log.
    return "read";
  }
  if (toolName.startsWith("COMPOSIO_")) {
    return /SEARCH_TOOLS|GET_TOOL_SCHEMAS|MANAGE_CONNECTIONS/.test(toolName) ? "read" : "mcp";
  }
  if (toolName.startsWith("mcp_")) {
    const action = toolName.split("_").slice(2).join("_");
    return READ_ONLY_VERB.test(action) ? "read" : "mcp";
  }
  if (toolName.startsWith("browser_")) {
    return /snapshot|screenshot|scroll|wait|tabs|close|get_|read|extract|console/.test(toolName) ? "read" : "execute";
  }
  return "other";
}

function host(url: unknown): string {
  try {
    return new URL(String(url)).host.replace(/^www\./, "");
  } catch {
    return String(url ?? "");
  }
}

function composioAction(slug: string): string {
  const [app, ...rest] = String(slug).toLowerCase().split("_");
  return `${app.charAt(0).toUpperCase()}${app.slice(1)}: ${rest.join(" ")}`;
}

export function toolLabel(name: string, args: unknown): { label: string; detail?: string } {
  const a = (args ?? {}) as Record<string, unknown>;
  if (name.startsWith("COMPOSIO_")) {
    if (/SEARCH_TOOLS/.test(name)) {
      const queries = Array.isArray(a.queries) ? a.queries.map((q) => (q as { use_case?: string })?.use_case ?? q) : [];
      return { label: "Looked up app actions", detail: queries.map(String).join(", ") || undefined };
    }
    if (/MULTI_EXECUTE/.test(name)) {
      const runs = Array.isArray(a.tools) ? a.tools.map((t) => composioAction((t as { tool_slug?: string })?.tool_slug ?? "")) : [];
      return { label: "Used connected apps", detail: runs.join(", ") || undefined };
    }
    return { label: composioAction(name.replace(/^COMPOSIO_/, "")) };
  }
  if (name.startsWith("mcp_")) {
    const [, id, ...rest] = name.split("_");
    return { label: `${mcpServerNames.get(id) ?? "MCP"}: ${rest.join(" ")}` };
  }
  switch (name) {
    case "web_search":
      return { label: "Searched the web", detail: String(a.query ?? "") };
    case "read_page": {
      const urls = Array.isArray(a.urls) ? a.urls : [a.urls ?? a.url];
      return { label: "Read webpage", detail: urls.map(host).join(", ") };
    }
    case "crawl_site":
      return { label: "Crawled site", detail: host(a.url) };
    case "memory_add":
      return { label: `Saved to ${a.scope ?? "agent"} memory`, detail: String(a.note ?? "") };
    case "memory_edit":
      return { label: `Updated ${a.scope ?? "agent"} memory` };
    case "memory_read":
      return { label: `Read ${a.scope ?? "agent"} memory` };
    case "analyze_spreadsheet":
      return { label: "Analyzed spreadsheet", detail: String(a.filename ?? "meetuniversity_sales_sample.csv") };
    case "generate_chart":
      return { label: "Generated chart", detail: String(a.title ?? "") };
    case "write_artifact":
      return { label: "Saved deliverable", detail: String(a.filename ?? "") };
    case "list_artifacts":
      return { label: "Listed workspace files" };
    case "read_artifact":
      return { label: "Read workspace file", detail: String(a.filename ?? "") };
    case "github_inspect_repo":
      return { label: "GitHub: inspect repo", detail: String(a.repo ?? "") };
    case "github_read_file":
      return { label: "GitHub: read file", detail: String(a.path ?? "") };
    case "github_create_issue":
      return { label: "GitHub: create issue", detail: String(a.title ?? "") };
    case "slack_send_message":
      return { label: "Slack: send message", detail: String(a.channel ?? "") };
    case "notion_search":
      return { label: "Notion: search", detail: String(a.query ?? "") };
    case "notion_create_page":
      return { label: "Notion: create page", detail: String(a.title ?? "") };
    case "email_draft":
      return { label: "Drafted email", detail: String(a.subject ?? "") };
    case "email_send":
      return { label: "Email: send", detail: String(a.to ?? "") };
    case CODE_MODE_TOOL:
      return { label: "Ran TypeScript sandbox" };
    case "ask_user":
      return { label: "Asked you" };
    default:
      if (name.startsWith("browser_")) {
        const action = name.slice("browser_".length).replace(/_/g, " ");
        return { label: `Browser: ${action}`, detail: a.url ? host(a.url) : undefined };
      }
      return { label: name.replace(/_/g, " ") };
  }
}

export function toolSources(result: unknown): Source[] | undefined {
  const r = result as { results?: Array<{ title?: string; url?: string }> } | null;
  if (!r || !Array.isArray(r.results)) return undefined;
  const sources = r.results
    .filter((x) => typeof x?.url === "string")
    .map((x) => ({ title: x.title || host(x.url), url: x.url as string }));
  return sources.length ? sources.slice(0, 8) : undefined;
}

export function toolPreview(result: unknown): string | undefined {
  if (result === undefined || result === null) return undefined;
  if (typeof result === "string") return result.slice(0, 500);
  const r = result as Record<string, unknown>;
  if (typeof r.answer === "string" && r.answer) return r.answer.slice(0, 500);
  if (typeof r.reason === "string") return r.reason.slice(0, 500);
  if (typeof r.error === "string") return r.error.slice(0, 500);
  try {
    return JSON.stringify(result, null, 2).slice(0, 500);
  } catch {
    return undefined;
  }
}

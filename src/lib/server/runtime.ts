// The agent harness glue: Mastra AgentController for interactive DM/room turns,
// plus standalone task-agent execution with multi-provider fallback & timeouts for DAG tasks.
import { Agent } from "@mastra/core/agent";
import { AgentController, type AgentControllerEvent, type Session } from "@mastra/core/agent-controller";
import type { MastraBrowser } from "@mastra/core/browser";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { randomUUID } from "node:crypto";
import type { Bot, ChatMessage, ConversationId, Part, RouteNote, TaskComplexity } from "@/lib/shared/types";
import { MASTRA_DB_URL, OWNER_ID } from "./config";
import { conversationGeneration, getBot, getRoom, saveMessage } from "./db";
import { publish } from "./bus";
import { costUsd, discoverOllama, findModel, getRoutingConfig, isModelConfigured, listFallbackModelIds, resolveExecutionModel } from "./models";
import { announceLiveView, createSession, releaseSession } from "./browserbase";
import { buildConnectorTools, connectionsVersion } from "./connectors";
import { systemPrompt } from "./prompt";
import { resolveDynamicSkills } from "./skills";
import { buildTools, taskNeedsWebSearch, toolCategory, toolLabel, toolPreview, toolSources } from "./tools";
import { cancelPendingApprovalsForConversation } from "./security";
import { getIntegrationCredentials, githubInspectRepo, liveDuckDuckGoSearch } from "./integrations";
import { analyzeSalesSpreadsheet } from "./spreadsheet";

interface BotRuntime {
  signature: string;
  holder: { bot: Bot };
  controller: AgentController;
  ready: Promise<void>;
  closeConnectors: () => Promise<void>;
}

interface State {
  storage: LibSQLStore;
  runtimes: Map<string, BotRuntime>;
  sessions: Map<string, Session>;
  chains: Map<string, Promise<unknown>>;
  running: Map<ConversationId, Set<string>>;
  folders: Map<string, TurnFolder>;
  stopEpoch: Map<ConversationId, number>;
}

const g = globalThis as unknown as {
  __opencrewbotRuntime?: State;
  __opencrewbotGoogleGate?: Promise<void>;
  __opencrewbotLastGoogleAt?: number;
  __opencrewbotOllamaLock?: Promise<void>;
};

async function withOllamaLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = g.__opencrewbotOllamaLock ?? Promise.resolve();
  let release!: () => void;
  g.__opencrewbotOllamaLock = new Promise<void>((r) => (release = r));
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

async function paceGoogleDispatch() {
  const prev = g.__opencrewbotGoogleGate ?? Promise.resolve();
  let release!: () => void;
  g.__opencrewbotGoogleGate = new Promise<void>((r) => (release = r));
  await prev;
  try {
    const waitMs = Math.max(0, 2200 - (Date.now() - (g.__opencrewbotLastGoogleAt ?? 0)));
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
    g.__opencrewbotLastGoogleAt = Date.now();
  } finally {
    release();
  }
}

function parseRetryDelaySeconds(err: unknown): number | null {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const m = msg.match(/retry in\s+([0-9]+(?:\.[0-9]+)?)s/i);
  return m ? Number(m[1]) : null;
}
const state: State = (g.__opencrewbotRuntime ??= {
  storage: new LibSQLStore({ id: "opencrewbot-mastra", url: MASTRA_DB_URL }),
  runtimes: new Map(),
  sessions: new Map(),
  chains: new Map(),
  running: new Map(),
  folders: new Map(),
  stopEpoch: new Map(),
});

const key = (conversationId: ConversationId, botId: string) => `${conversationId}|${botId}`;

async function signatureOf(bot: Bot): Promise<string> {
  return JSON.stringify({
    tools: bot.tools,
    approval: bot.approval,
    controlledPolicy: bot.controlledPolicy,
    skills: bot.skills,
    connections: bot.connections,
    connectionsVersion: await connectionsVersion(),
    modelConfigured: await isModelConfigured(bot.model),
  });
}

async function createBrowser(bot: Bot): Promise<MastraBrowser | undefined> {
  if (!bot.tools.browser || !process.env.BROWSERBASE_API_KEY) return undefined;
  const { AgentBrowser } = await import("@mastra/agent-browser");
  const model = await findModel(bot.model);
  return new AgentBrowser({
    cdpUrl: () => createSession(bot.id),
    scope: "shared",
    onLaunch: () => announceLiveView(bot.id),
    onClose: () => releaseSession(bot.id),
    excludeTools: model?.vision ? [] : ["browser_screenshot"],
  }) as unknown as MastraBrowser;
}

async function buildRuntime(bot: Bot, conversationId?: ConversationId): Promise<BotRuntime> {
  const holder = { bot };
  const memory = new Memory({ storage: state.storage, options: { lastMessages: 40 } });
  const roomId = conversationId?.startsWith("room:") ? conversationId.slice("room:".length) : undefined;
  const room = roomId ? await getRoom(roomId) : null;
  const initialResolved = await resolveExecutionModel(bot, "balanced");
  const builtIn = await buildTools(bot, {
    conversationId,
    roomId,
    projectId: room?.projectId ?? roomId,
    taskHint: "chat",
    disableCodeMode: bot.isChiefOfStaff || initialResolved.modelId.startsWith("groq/") || initialResolved.modelId.startsWith("ollama/"),
  });
  const connectors = await buildConnectorTools(bot, `bot-${bot.id}-${Date.now()}`);
  const capabilities = [...builtIn.capabilities, ...connectors.capabilities];

  const agent = new Agent({
    id: `bot-${bot.id}`,
    name: bot.name,
    instructions: async () => {
      const skills = await resolveDynamicSkills("", holder.bot.skills);
      return systemPrompt(holder.bot, capabilities, builtIn.instructions, {
        roomId,
        projectId: room?.projectId ?? roomId,
        activeSkills: skills,
      });
    },
    model: async () => (await resolveExecutionModel(holder.bot, "balanced")).mastraModel,
    defaultOptions: async () => {
      const m = await resolveExecutionModel(holder.bot, "balanced");
      return {
        maxRetries: 0,
        modelSettings: m.modelId.startsWith("groq/")
          ? { maxOutputTokens: 850 }
          : m.modelId.startsWith("ollama/")
            ? { maxOutputTokens: 2400 }
            : undefined,
      };
    },
    tools: { ...connectors.tools, ...builtIn.tools },
    memory,
  });

  const browser = await createBrowser(bot);
  const controller = new AgentController({
    id: `controller-${bot.id}`,
    agent,
    storage: state.storage,
    modes: [{ id: "chat", name: "Chat", metadata: { default: true } }],
    browser,
    toolCategoryResolver: toolCategory,
    disableBuiltinTools: [
      "submit_plan",
      "task_write",
      "task_update",
      "task_complete",
      "task_check",
      "subagent",
      ...(bot.tools.askUser ? [] : (["ask_user"] as const)),
    ],
  });
  return {
    signature: `${await signatureOf(bot)}|${initialResolved.modelId}`,
    holder,
    controller,
    ready: controller.init(),
    closeConnectors: connectors.close,
  };
}

function isBotBusy(botId: string): boolean {
  for (const bots of state.running.values()) if (bots.has(botId)) return true;
  return false;
}

async function dropRuntime(botId: string): Promise<void> {
  const runtime = state.runtimes.get(botId);
  if (!runtime) return;
  state.runtimes.delete(botId);
  for (const k of [...state.sessions.keys()]) if (k.endsWith(`|${botId}`)) state.sessions.delete(k);
  await runtime.controller.destroy().catch(() => {});
  await runtime.closeConnectors().catch(() => {});
  await releaseSession(botId);
}

async function runtimeFor(bot: Bot, conversationId?: ConversationId): Promise<BotRuntime> {
  let runtime = state.runtimes.get(bot.id);
  const sig = `${await signatureOf(bot)}|${(await resolveExecutionModel(bot)).modelId}`;
  if (runtime && runtime.signature !== sig && !isBotBusy(bot.id)) {
    await dropRuntime(bot.id);
    runtime = undefined;
  }
  if (!runtime) {
    runtime = await buildRuntime(bot, conversationId);
    state.runtimes.set(bot.id, runtime);
  }
  runtime.holder.bot = bot;
  await runtime.ready;
  return runtime;
}

async function sessionFor(bot: Bot, conversationId: ConversationId): Promise<Session> {
  const runtime = await runtimeFor(bot, conversationId);
  const generation = await conversationGeneration(conversationId);
  const threadId = `${conversationId}:${bot.id}:${generation}`;
  const k = key(conversationId, bot.id);
  const cached = state.sessions.get(k);
  if (cached && cached.thread.getId() === threadId) return cached;
  const session = await runtime.controller.createSession({ resourceId: OWNER_ID, scope: conversationId, threadId });
  await session.permissions.setForCategory({ category: "read", policy: "allow" });
  await session.permissions.setForCategory({ category: "edit", policy: "allow" });
  await session.permissions.setForCategory({ category: "other", policy: "allow" });
  await session.permissions.setForCategory({ category: "mcp", policy: bot.approval === "full" ? "allow" : "ask" });
  await session.permissions.setForCategory({ category: "execute", policy: bot.approval === "full" ? "allow" : "ask" });
  state.sessions.set(k, session);
  return session;
}

function setRunning(conversationId: ConversationId, botId: string, on: boolean) {
  const bots = state.running.get(conversationId) ?? new Set<string>();
  if (on) bots.add(botId);
  else bots.delete(botId);
  if (bots.size) state.running.set(conversationId, bots);
  else state.running.delete(conversationId);
  publish({ type: "running", conversationId, botIds: [...bots] });
}

export function stopEpochOf(conversationId: ConversationId): number {
  return state.stopEpoch.get(conversationId) ?? 0;
}

export function runningBots(conversationId: ConversationId): string[] {
  return [...(state.running.get(conversationId) ?? [])];
}

class TurnFolder {
  readonly message: ChatMessage;
  private textPart = new Map<string, number>();
  private reasoningPart = new Map<string, number>();
  private toolPart = new Map<string, number>();
  private input = 0;
  private output = 0;
  private resolveDone!: (m: ChatMessage) => void;
  readonly done = new Promise<ChatMessage>((r) => (this.resolveDone = r));
  finished = false;

  constructor(conversationId: ConversationId, bot: Bot, modelId: string, simulated: boolean, route?: RouteNote) {
    this.message = {
      id: randomUUID(),
      conversationId,
      role: "bot",
      botId: bot.id,
      createdAt: new Date().toISOString(),
      status: "streaming",
      parts: [],
      model: modelId,
      simulated,
      route,
    };
  }

  private emit(persist = false) {
    publish({ type: "message", message: this.message });
    if (persist) void saveMessage(this.message);
  }

  private streamInto(kind: "text" | "reasoning", sourceId: string, delta: string) {
    const index = kind === "text" ? this.textPart : this.reasoningPart;
    let i = index.get(sourceId);
    const last = this.message.parts.length - 1;
    if (i === undefined || i !== last) {
      this.message.parts.push({ kind, text: "" });
      i = this.message.parts.length - 1;
      index.set(sourceId, i);
      this.emit();
    }
    const part = this.message.parts[i] as { text: string };
    part.text += delta;
    publish({ type: "delta", conversationId: this.message.conversationId, messageId: this.message.id, partIndex: i, kind, delta });
  }

  private tool(toolCallId: string): Extract<Part, { kind: "tool" }> | undefined {
    const i = this.toolPart.get(toolCallId);
    return i === undefined ? undefined : (this.message.parts[i] as Extract<Part, { kind: "tool" }>);
  }

  waitingOnPerson(): boolean {
    return this.message.parts.some(
      (p) => (p.kind === "tool" && p.status === "awaiting-approval") || (p.kind === "question" && p.answer === undefined),
    );
  }

  handle(event: AgentControllerEvent) {
    if (this.finished) return;
    switch (event.type) {
      case "message_update": {
        if (event.event.type === "text-delta") this.streamInto("text", event.id, event.event.delta);
        else if (event.event.type === "reasoning-delta") this.streamInto("reasoning", event.id, event.event.delta);
        break;
      }
      case "tool_start": {
        if (event.toolName === "ask_user" || this.toolPart.has(event.toolCallId)) break;
        const { label, detail } = toolLabel(event.toolName, event.args);
        this.message.parts.push({ kind: "tool", toolCallId: event.toolCallId, name: event.toolName, label, detail, status: "running" });
        this.toolPart.set(event.toolCallId, this.message.parts.length - 1);
        this.emit(true);
        break;
      }
      case "tool_approval_required": {
        let part = this.tool(event.toolCallId);
        if (!part) {
          const { label, detail } = toolLabel(event.toolName, event.args);
          this.message.parts.push({ kind: "tool", toolCallId: event.toolCallId, name: event.toolName, label, detail, status: "awaiting-approval" });
          this.toolPart.set(event.toolCallId, this.message.parts.length - 1);
          part = this.tool(event.toolCallId);
        }
        part!.status = "awaiting-approval";
        this.emit(true);
        break;
      }
      case "tool_suspended": {
        if (event.toolName !== "ask_user") break;
        const payload = (event.suspendPayload ?? {}) as { question?: string; options?: { label: string; description?: string }[] };
        this.message.parts.push({
          kind: "question",
          toolCallId: event.toolCallId,
          question: payload.question ?? String((event.args as { question?: string })?.question ?? "The bot has a question."),
          options: payload.options ?? [],
        });
        this.emit(true);
        break;
      }
      case "tool_end": {
        const part = this.tool(event.toolCallId);
        if (!part) break;
        part.status = event.denied ? "denied" : event.isError ? "error" : "done";
        part.preview = toolPreview(event.result);
        part.sources = toolSources(event.result);
        this.emit(true);
        break;
      }
      case "usage_update": {
        const u = event.usage as { promptTokens?: number; completionTokens?: number };
        this.input += u.promptTokens ?? 0;
        this.output += u.completionTokens ?? 0;
        break;
      }
      case "error": {
        this.message.error = event.error?.message || "The model returned an error.";
        break;
      }
      case "agent_end": {
        if (event.reason === "suspended") {
          this.emit(true);
          break;
        }
        void this.finish(event.reason === "aborted" ? "stopped" : event.reason === "error" ? "error" : "done");
        break;
      }
    }
  }

  answer(toolCallId: string, answer: string) {
    const part = this.message.parts.find((p) => p.kind === "question" && p.toolCallId === toolCallId);
    if (part && part.kind === "question") part.answer = answer;
    this.emit(true);
  }

  async finish(status: ChatMessage["status"], error?: string) {
    if (this.finished) return;
    this.finished = true;
    if (error) this.message.error = error;
    if (this.message.error && status === "done" && !this.message.parts.some((p) => p.kind === "text" && p.text.trim())) {
      status = "error";
    }
    this.message.status = status;
    for (const p of this.message.parts) {
      if (p.kind === "text") {
        p.text = p.text.replace(/<think>[\s\S]*?<\/think>\s*/gi, "").trim();
      }
      if (p.kind === "tool" && (p.status === "running" || p.status === "awaiting-approval")) {
        p.status = status === "stopped" ? "denied" : "error";
      }
    }
    if (!this.message.simulated) {
      const model = await findModel(this.message.model ?? "");
      this.message.usage = { input: this.input, output: this.output, costUsd: costUsd(model, this.input, this.output) };
    } else {
      this.message.usage = { input: this.input, output: this.output, costUsd: 0 };
    }
    await saveMessage(this.message);
    publish({ type: "message", message: this.message });
    this.resolveDone(this.message);
  }
}

export interface TurnRequest {
  bot: Bot;
  conversationId: ConversationId;
  content: string;
  route?: RouteNote;
}

export function runTurn(request: TurnRequest): Promise<ChatMessage | null> {
  const k = key(request.conversationId, request.bot.id);
  const epoch = state.stopEpoch.get(request.conversationId) ?? 0;
  const previous = state.chains.get(k) ?? Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(() => ((state.stopEpoch.get(request.conversationId) ?? 0) === epoch ? executeTurn(request) : null));
  state.chains.set(k, next);
  void next.finally(() => {
    if (state.chains.get(k) === next) state.chains.delete(k);
  });
  return next;
}

async function executeTurn({ bot, conversationId, content, route }: TurnRequest): Promise<ChatMessage> {
  const latest = (await getBot(bot.id)) ?? bot;
  const resolved = await resolveExecutionModel(latest, "balanced");
  const k = key(conversationId, latest.id);
  const folder = new TurnFolder(conversationId, latest, resolved.modelId, resolved.simulated, route);
  setRunning(conversationId, latest.id, true);
  state.folders.set(k, folder);
  await saveMessage(folder.message);
  publish({ type: "message", message: folder.message });

  const startEpoch = stopEpochOf(conversationId);
  let unsubscribe: (() => void) | undefined;
  try {
    const session = await sessionFor(latest, conversationId);
    unsubscribe = session.subscribe((event) => folder.handle(event));
    await session.sendMessage({ content });
    if (!folder.finished && !folder.waitingOnPerson()) await folder.finish("done");
    const primaryMsg = await folder.done;

    if (
      primaryMsg.status === "error" &&
      !resolved.simulated &&
      !primaryMsg.parts.some((p) => p.kind === "text" && p.text.trim()) &&
      stopEpochOf(conversationId) === startEpoch
    ) {
      const fallbacks = await listFallbackModelIds(resolved.modelId, "balanced");
      if (fallbacks.length > 0) {
        try {
          const fbRes = await executeTaskWithAgent({
            bot: { ...latest, model: fallbacks[0], fallbackModels: fallbacks.slice(1), tools: { ...latest.tools, codeMode: false } },
            prompt: content,
            complexity: "balanced",
            conversationId,
            timeoutMs: fallbacks[0]?.startsWith("ollama/") ? 55_000 : 48_000,
          });
          primaryMsg.status = "done";
          primaryMsg.error = undefined;
          primaryMsg.model = fbRes.modelUsed;
          primaryMsg.simulated = fbRes.simulated;
          primaryMsg.parts = [{ kind: "text", text: fbRes.text }];
          primaryMsg.usage = { input: 0, output: fbRes.tokensUsed, costUsd: fbRes.costUsd };
          await saveMessage(primaryMsg);
          publish({ type: "message", message: primaryMsg });
        } catch {
          // Keep original error message if all fallbacks also failed
        }
      }
    }
    return primaryMsg;
  } catch (error) {
    await folder.finish("error", error instanceof Error ? error.message : String(error));
    return folder.message;
  } finally {
    unsubscribe?.();
    if (state.folders.get(k) === folder) state.folders.delete(k);
    setRunning(conversationId, latest.id, false);
  }
}

function cleanLlmMarkdown(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^<think>[\s\S]*$/gi, "")
    .replace(/```(?:markdown|md)\s*\r?\n([\s\S]*?)(?:\r?\n```|$)/gi, "$1")
    .trim();
}

function extractCleanMarkdownOutput(raw: string): string {
  const withoutRaw = raw.replace(/\r?\nraw\r?\n[\s\S]*$/i, "");
  const cleaned = cleanLlmMarkdown(withoutRaw);
  const execMatches = [...cleaned.matchAll(/(?:^|\n)((?:###?\s+Executive Summary|\*\*Executive Summary\*\*)[\s\S]*)/gi)];
  const substantiveExec = [...execMatches].reverse().find((m) => !/\[(?:One sentence|Detail with citations)\]/i.test(m[1]) && m[1].trim().length >= 120);
  if (substantiveExec) {
    return cleanLlmMarkdown(substantiveExec[1]);
  }
  if (/^(?:we |let'?s |first,|i need to|the user|okay,|however,|to answer|note:)/i.test(cleaned)) {
    const headingMatch = cleaned.match(/\n(#{1,3}\s+[A-Z][\s\S]*)/);
    if (headingMatch && headingMatch[1].trim().length >= 140) {
      return cleanLlmMarkdown(headingMatch[1]);
    }
    const finalMatch = cleaned.match(/(?:^|\n)(?:Final[^:\n]{0,30}:\s*\n+)([\s\S]*)/i);
    if (finalMatch && finalMatch[1].trim().length >= 100) {
      return cleanLlmMarkdown(finalMatch[1]);
    }
  }
  return cleaned;
}

export async function generateOllamaDirect(params: {
  modelId: string;
  system: string;
  prompt: string;
  timeoutMs: number;
  maxTokens?: number;
  markdownPrefill?: boolean;
  abortSignal?: AbortSignal;
}) {
  const modelName = params.modelId.replace(/^ollama\//, "");
  const { baseUrl } = await discoverOllama();
  const isThinkingModel = /qwen3|deepseek-r1|qwq/i.test(modelName);
  const prefill = params.markdownPrefill ? "### Executive Summary\n" : "";
  return withOllamaLock(async () => {
    const ac = new AbortController();
    const onParent = () => ac.abort(new Error("Task cancelled."));
    if (params.abortSignal?.aborted) throw new Error("Task cancelled.");
    params.abortSignal?.addEventListener("abort", onParent, { once: true });
    const timer = setTimeout(() => ac.abort(new Error(`Task timed out after ${Math.round(params.timeoutMs / 1000)}s`)), params.timeoutMs);
    try {
      const messages = [
        {
          role: "system",
          content: `${params.system}\n\nIMPORTANT: Output concise structured Markdown (or strict JSON if requested), preserving exact metrics and URLs. Do NOT write inner monologue or placeholder brackets.`,
        },
        { role: "user", content: params.prompt },
        ...(prefill ? [{ role: "assistant", content: prefill }] : []),
      ];
      const sendChat = async (includeThinkFalse: boolean) =>
        fetch(`${baseUrl}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ac.signal,
          body: JSON.stringify({
            model: modelName,
            stream: false,
            ...(includeThinkFalse ? { think: false } : {}),
            messages,
            options: {
              num_predict: params.maxTokens ?? 1100,
              temperature: 0.2,
              ...(prefill ? { stop: ["\nraw\n", "\nraw\r\n", "\nWe are given", "\nWe must "] } : {}),
            },
          }),
        });

      let res = await sendChat(isThinkingModel);
      if (res.status === 400 && isThinkingModel) {
        res = await sendChat(false);
      }
      if (!res.ok) {
        throw new Error(`Ollama API error ${res.status}: ${await res.text().catch(() => "")}`);
      }
      const data = (await res.json()) as {
        message?: { content?: string; thinking?: string };
        prompt_eval_count?: number;
        eval_count?: number;
      };
      const bodyText = (data.message?.content || data.message?.thinking || "").trim();
      const rawContent = prefill && bodyText && !bodyText.startsWith("###") ? `${prefill}${bodyText}` : bodyText;
      return {
        text: extractCleanMarkdownOutput(rawContent),
        usage: {
          inputTokens: data.prompt_eval_count ?? 0,
          outputTokens: data.eval_count ?? 0,
          totalTokens: (data.prompt_eval_count ?? 0) + (data.eval_count ?? 0),
        },
        steps: [] as Array<{ text?: string }>,
      };
    } catch (err) {
      if (ac.signal.aborted && !params.abortSignal?.aborted) {
        throw new Error(`Task timed out after ${Math.round(params.timeoutMs / 1000)}s`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
      params.abortSignal?.removeEventListener("abort", onParent);
    }
  });
}

async function gatherPreGroundedEvidence(bot: Bot, hintText: string): Promise<{ text: string; toolsUsed: string[] }> {
  const parts: string[] = [];
  const used: string[] = [];

  if (bot.tools.dataAnalysis || /\b(csv|xlsx|spreadsheet|sales|funnel)\b/i.test(hintText)) {
    try {
      const sheet = await analyzeSalesSpreadsheet();
      used.push("analyze_spreadsheet");
      parts.push(`### Spreadsheet Analysis\n${JSON.stringify({ totals: sheet.totals, bottlenecks: sheet.bottlenecks, byProductLine: sheet.byProductLine, byChannel: sheet.byChannel }).slice(0, 2000)}`);
    } catch {
      // ignore if no spreadsheet
    }
  }

  const repoMatch = hintText.match(/\b([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)\b/);
  if (repoMatch && (bot.skills.includes("code-review") || /\b(github|repo|repository)\b/i.test(hintText))) {
    try {
      const repo = await githubInspectRepo(repoMatch[1]);
      used.push("github_inspect_repo");
      parts.push(`### GitHub Repo (${repo.repo})\n${JSON.stringify({ description: repo.description, language: repo.language, stars: repo.stars, openIssuesCount: repo.openIssuesCount, openIssues: repo.openIssues.slice(0, 5), topFiles: repo.topFiles.slice(0, 15) }).slice(0, 2000)}`);
    } catch {
      // ignore invalid repo match
    }
  }

  if (taskNeedsWebSearch(bot, hintText, true)) {
    try {
      const creds = await getIntegrationCredentials();
      const query = hintText
        .replace(/^(research|analyze|verify|evaluate|compare)\s+/i, "")
        .replace(/[^\w\s./-]/g, " ")
        .trim()
        .slice(0, 120);
      if (creds.tavilyKey) {
        const res = await fetch("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ api_key: creds.tavilyKey, query, max_results: 4, include_answer: true }),
          signal: AbortSignal.timeout(12_000),
        });
        if (res.ok) {
          const data = (await res.json()) as { answer?: string; results?: Array<{ title?: string; url?: string; content?: string }> };
          used.push("web_search");
          const snippets = (data.results ?? []).map((r) => `- **${r.title}** (${r.url}): ${String(r.content || "").slice(0, 240)}`).join("\n");
          parts.push(`### Live Tavily Search ("${query}")\n${data.answer ? `Summary: ${String(data.answer).slice(0, 450)}\n` : ""}${snippets}`);
        }
      } else {
        const ddg = await liveDuckDuckGoSearch(query, 4);
        used.push("web_search");
        parts.push(`### Keyless Web Search ("${query}")\n${ddg.results.map((r) => `- **${r.title}** (${r.url}): ${r.snippet}`).join("\n")}`);
      }
    } catch {
      // ignore search error
    }
  }

  return { text: parts.join("\n\n").slice(0, 4500), toolsUsed: used };
}

/** Execute a focused autonomous task step with dynamic skills, multi-model fallback, and timeout. */
export async function executeTaskWithAgent(params: {
  bot: Bot;
  prompt: string;
  complexity: TaskComplexity;
  conversationId?: ConversationId;
  runId?: string;
  taskId?: string;
  roomId?: string;
  projectId?: string;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  disableTools?: boolean;
  taskHint?: string;
}): Promise<{ text: string; modelUsed: string; tokensUsed: number; costUsd: number | null; simulated: boolean; toolsUsed?: string[] }> {
  const {
    bot,
    prompt,
    complexity,
    conversationId,
    runId,
    taskId,
    roomId,
    projectId,
    timeoutMs = 180_000,
    abortSignal,
    disableTools = false,
    taskHint,
  } = params;
  const resolvedPrimary = await resolveExecutionModel(bot, complexity);
  const candidates = [resolvedPrimary];
  const routingCfg = await getRoutingConfig();

  const fallbackIds = resolvedPrimary.simulated
    ? []
    : [...(bot.fallbackModels ?? []), ...(routingCfg.fallbackOrder ?? []), ...(await listFallbackModelIds(resolvedPrimary.modelId, complexity))];

  for (const fb of [...new Set(fallbackIds)]) {
    if (fb && fb !== resolvedPrimary.modelId && (await isModelConfigured(fb))) {
      const fbBot = { ...bot, model: fb, fallbackModels: [] };
      const next = await resolveExecutionModel(fbBot, complexity, true);
      if (!next.simulated && !candidates.some((c) => c.modelId === next.modelId)) {
        candidates.push(next);
      }
    }
  }

  const connectors = await buildConnectorTools(bot, `task-${runId ?? "x"}-${bot.id}-${Date.now()}`);
  const activeSkills = await resolveDynamicSkills(prompt, bot.skills);
  const deadline = Date.now() + timeoutMs;
  let cloudFailures = 0;
  let lastError: unknown;
  try {
    for (const candidate of candidates) {
      const isOllama = candidate.modelId.startsWith("ollama/");
      // Skip excess cloud fallbacks after 2 cloud failures so local Ollama still runs cleanly instead of starving.
      if (!isOllama && cloudFailures >= 2 && candidates.some((c) => c.modelId.startsWith("ollama/"))) {
        continue;
      }
      const effectiveDeadline = isOllama ? Math.max(deadline, Date.now() + 65_000) : deadline;
      const remainingMs = effectiveDeadline - Date.now();
      if (remainingMs <= 1000) break;
      const attemptTimeoutMs = Math.min(remainingMs, isOllama ? 60_000 : 22_000);
      let preGroundedTools: string[] = [];
      try {
        const hasUpstreamInputs = prompt.includes("## Inputs From Teammates");
        const isPureUpstreamVerification = Boolean(taskId) && complexity !== "code" && hasUpstreamInputs && /verif|audit|critique|risk|synth|summar/i.test(taskHint ?? "");
        let omitTools = disableTools || (Boolean(taskId) && candidate.modelId.startsWith("groq/") && (complexity === "fast" || isPureUpstreamVerification));
        let effectivePrompt = omitTools
          ? `${prompt}\n\nSYNTHESIS MODE: All required data and teammate findings are already supplied above. Do NOT emit <tool_call> tags or request tools—write the complete final Markdown deliverable directly.`
          : prompt;
        if (isOllama && !omitTools) {
          omitTools = true;
          if (hasUpstreamInputs) {
            effectivePrompt = `${prompt}\n\nSYNTHESIS MODE: Use the verified teammate findings above directly and cite exact URLs in concise Markdown. Do NOT emit tool calls.`;
          } else if (taskId || /\b(search|research|compare|competitor|pricing|news|latest|csv|xlsx|spreadsheet|sales|github|repo)\b/i.test(taskHint ?? prompt)) {
            const preEvidence = await gatherPreGroundedEvidence(bot, taskHint ?? prompt);
            if (preEvidence.text) {
              preGroundedTools = preEvidence.toolsUsed;
              effectivePrompt = `${prompt}\n\n## Verified Live Evidence (Retrieved Directly)\n${preEvidence.text}\n\nSYNTHESIS MODE: Write a concise structured Markdown response directly using the verified evidence and citing URLs. Do NOT emit tool calls.`;
            }
          }
        }
        const builtIn = await buildTools(bot, {
          conversationId,
          runId,
          taskId,
          roomId,
          projectId,
          complexity,
          taskHint: taskHint ?? prompt,
          disableCodeMode: candidate.modelId.startsWith("groq/") || isOllama || (Boolean(taskId) && complexity !== "code"),
          disableTools: omitTools,
        });
        const capabilities = omitTools ? [] : [...builtIn.capabilities, ...connectors.capabilities];
        const instructions = systemPrompt(bot, capabilities, builtIn.instructions, { roomId, projectId, activeSkills });

        // Respect Groq free-tier 7000 ITPM and keep local Ollama prompts fast to evaluate.
        const maxPromptChars = candidate.modelId.startsWith("groq/") ? 9000 : isOllama ? 5200 : 24000;
        if (effectivePrompt.length > maxPromptChars) {
          effectivePrompt = `${effectivePrompt.slice(0, maxPromptChars)}\n\n...(truncated to fit model input budget; summarize key facts and cite URLs cleanly in Markdown).`;
        }

        const candidateSettings = candidate.modelId.startsWith("groq/")
          ? { maxOutputTokens: 850 }
          : isOllama
            ? { maxOutputTokens: 1350 }
            : undefined;
        const agent = new Agent({
          id: `task-agent-${bot.id}`,
          name: bot.name,
          instructions,
          model: candidate.mastraModel,
          maxRetries: 0,
          tools: omitTools ? {} : { ...connectors.tools, ...builtIn.tools },
        });

        const runAttempt = async (
          overrideAgent: { generate: typeof agent.generate } = agent,
          overridePrompt = effectivePrompt,
          maxStepsOverride?: number,
        ) => {
          if (isOllama && (omitTools || overrideAgent !== agent)) {
            return generateOllamaDirect({
              modelId: candidate.modelId,
              system: instructions,
              prompt: overridePrompt,
              timeoutMs: attemptTimeoutMs,
              markdownPrefill: true,
              abortSignal,
            });
          }
          const runOnce = async () => {
            if (candidate.modelId.startsWith("google/")) await paceGoogleDispatch();
            const attemptAc = new AbortController();
            const onParentAbort = () => attemptAc.abort(new Error("Task cancelled."));
            if (abortSignal?.aborted) {
              onParentAbort();
              throw new Error("Task cancelled.");
            }
            abortSignal?.addEventListener("abort", onParentAbort, { once: true });
            let attemptTimer: ReturnType<typeof setTimeout> | undefined;
            const timeoutPromise = new Promise<never>((_, reject) => {
              const abortHandler = () => reject(new Error("Task cancelled."));
              attemptAc.signal.addEventListener("abort", abortHandler, { once: true });
              attemptTimer = setTimeout(() => {
                attemptAc.signal.removeEventListener("abort", abortHandler);
                const err = new Error(`Task timed out after ${Math.round(attemptTimeoutMs / 1000)}s`);
                attemptAc.abort(err);
                reject(err);
              }, attemptTimeoutMs);
            });
            try {
              return await Promise.race([
                overrideAgent.generate(overridePrompt, {
                  maxSteps: maxStepsOverride ?? (omitTools ? 1 : 6),
                  modelSettings: candidateSettings,
                  abortSignal: attemptAc.signal,
                }),
                timeoutPromise,
              ]);
            } finally {
              if (attemptTimer) clearTimeout(attemptTimer);
              abortSignal?.removeEventListener("abort", onParentAbort);
            }
          };
          if (abortSignal?.aborted) throw new Error("Task cancelled.");
          return isOllama ? withOllamaLock(runOnce) : runOnce();
        };

        let result;
        try {
          result = await runAttempt();
        } catch (firstErr) {
          const msg = firstErr instanceof Error ? firstErr.message : String(firstErr ?? "");
          const delaySec = candidate.modelId.startsWith("google/") ? parseRetryDelaySeconds(firstErr) : null;
          const googleBusy503 = candidate.modelId.startsWith("google/") && /503|UNAVAILABLE|high demand|overloaded/i.test(msg);

          if ((delaySec !== null && delaySec <= 15 && effectiveDeadline - Date.now() > (delaySec + 8) * 1000) || (googleBusy503 && effectiveDeadline - Date.now() > 10_000)) {
            const waitMs = googleBusy503 ? 2500 : Math.ceil((delaySec ?? 2) * 1000) + 600;
            await new Promise((r) => setTimeout(r, waitMs));
            result = await runAttempt();
          } else if (candidate.modelId.startsWith("groq/") && !omitTools && /tool_use_failed|validation failed|failed_generation/i.test(msg)) {
            const evidence = await gatherPreGroundedEvidence(bot, taskHint ?? prompt);
            if (!evidence.text) throw firstErr;
            preGroundedTools = evidence.toolsUsed;
            const groundedAgent = new Agent({
              id: `task-agent-${bot.id}`,
              name: bot.name,
              instructions,
              model: candidate.mastraModel,
              maxRetries: 0,
              tools: {},
            });
            const groundedPrompt = `${prompt}\n\n## Verified Live Evidence (Retrieved Directly)\n${evidence.text}\n\nSYNTHESIS MODE: Answer using ONLY the verified evidence above, citing exact URLs and metrics cleanly in raw Markdown (no <tool_call> tags or \`\`\`markdown code wrappers).`;
            result = await runAttempt(groundedAgent, groundedPrompt, 1);
          } else {
            throw firstErr;
          }
        }
        const usage = (result as { usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number } }).usage;
        const inputTok = usage?.inputTokens ?? 0;
        const outputTok = usage?.outputTokens ?? 0;
        const totalTok = usage?.totalTokens ?? inputTok + outputTok;
        const steps = (
          result as {
            steps?: Array<{
              text?: string;
              toolCalls?: Array<{ payload?: { toolName?: string }; toolName?: string }>;
              toolResults?: Array<{ payload?: { toolName?: string; result?: unknown }; toolName?: string; result?: unknown }>;
            }>;
          }
        ).steps ?? [];
        const toolsUsed = [
          ...new Set([
            ...preGroundedTools,
            ...steps
              .flatMap((s) => s.toolCalls ?? [])
              .map((c) => c.payload?.toolName ?? c.toolName ?? "")
              .filter(Boolean),
          ]),
        ];
        const modelMeta = await findModel(candidate.modelId);
        let rawText = cleanLlmMarkdown(
          (result.text || "").trim() || [...steps].reverse().find((s) => s.text?.trim())?.text?.trim() || "",
        );

        if ((omitTools || preGroundedTools.length > 0) && /<tool_call>/i.test(rawText)) {
          const stripped = cleanLlmMarkdown(rawText.replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, ""));
          if (stripped.length < 120) {
            throw new Error("Synthesis step emitted unrequested <tool_call> tags.");
          }
          rawText = stripped;
        }

        // If tool calls consumed all maxSteps without producing final narrative prose, run a 1-shot no-tool summary over tool results.
        if (!rawText && toolsUsed.length > 0 && !candidate.simulated) {
          const toolEvidence = steps
            .flatMap((s) => s.toolResults ?? [])
            .map((tr) => {
              const name = tr.payload?.toolName ?? tr.toolName ?? "tool";
              const payload = tr.payload?.result ?? tr.result;
              return `### ${name}\n${JSON.stringify(payload).slice(0, 2200)}`;
            })
            .join("\n\n")
            .slice(0, 6500);
          if (toolEvidence) {
            const summarizer = new Agent({
              id: `task-synth-${bot.id}`,
              name: bot.name,
              instructions,
              model: candidate.mastraModel,
              maxRetries: 0,
              tools: {},
            });
            const synth = await Promise.race([
              summarizer.generate(
                `${prompt}\n\n## Observed Tool Outputs\n${toolEvidence}\n\nSummarize these exact tool findings clearly in raw Markdown with concrete metrics, charts/artifact links, and cited URLs.`,
                { maxSteps: 1, modelSettings: candidateSettings },
              ),
              new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Tool synthesis timed out")), 20_000)),
            ]).catch(() => null);
            if (synth?.text) {
              rawText = cleanLlmMarkdown(synth.text);
            }
          }
        }

        const cleanText = rawText;
        return {
          text: cleanText || (toolsUsed.length ? `Executed tools: ${toolsUsed.join(", ")}.` : "(No text output returned)"),
          modelUsed: candidate.modelId,
          tokensUsed: totalTok,
          costUsd: candidate.simulated ? 0 : costUsd(modelMeta, inputTok, outputTok),
          simulated: candidate.simulated,
          toolsUsed,
        };
      } catch (err) {
        if (!isOllama) cloudFailures += 1;
        lastError = err;
        console.warn("[ocb-fallback]", bot.handle, candidate.modelId, err instanceof Error ? err.message : String(err));
        if (abortSignal?.aborted) throw err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError ?? "Task execution failed."));
  } finally {
    await connectors.close().catch(() => {});
  }
}

export async function respondToApproval(conversationId: ConversationId, botId: string, toolCallId: string, approve: boolean) {
  const session = state.sessions.get(key(conversationId, botId));
  if (!session) throw new Error("That request is no longer waiting. The bot may have restarted.");
  await session.respondToToolApproval({ toolCallId, decision: approve ? "approve" : "decline" });
}

export async function answerQuestion(conversationId: ConversationId, botId: string, toolCallId: string, answer: string) {
  const k = key(conversationId, botId);
  const session = state.sessions.get(k);
  if (!session) throw new Error("That question is no longer waiting. The bot may have restarted.");
  state.folders.get(k)?.answer(toolCallId, answer);
  await session.respondToToolSuspension({ toolCallId, resumeData: answer });
}

export async function stopConversation(conversationId: ConversationId) {
  state.stopEpoch.set(conversationId, (state.stopEpoch.get(conversationId) ?? 0) + 1);
  await cancelPendingApprovalsForConversation(conversationId);
  for (const [k, session] of state.sessions) {
    if (!k.startsWith(`${conversationId}|`)) continue;
    const folder = state.folders.get(k);
    try {
      session.abort();
    } catch {
      // nothing running
    }
    if (folder && !folder.finished) await folder.finish("stopped");
  }
}

export async function resetBot(botId: string) {
  if (!isBotBusy(botId)) await dropRuntime(botId);
}

export function forgetConversation(conversationId: ConversationId) {
  for (const k of [...state.sessions.keys()]) if (k.startsWith(`${conversationId}|`)) state.sessions.delete(k);
}

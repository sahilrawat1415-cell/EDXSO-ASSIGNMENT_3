// Application service layer: boot, seeding (8+ agents, 4+ rooms, 8 skills, sample data),
// bots, rooms, conversations, and startup recovery.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Bot, BotInput, ChatMessage, ConversationId, ConversationSummary, Room, RoomInput } from "@/lib/shared/types";
import { DATA_DIR } from "./config";
import { InputError } from "./errors";
import * as store from "./db";
import { publish } from "./bus";
import { bestAvailableModelId, isSavedBotModelHealthy } from "./models";
import { deleteWorkspace, ensureInitialSharedMemory, writeMemory } from "./memory-files";
import { forgetConversation, resetBot, runTurn, runningBots, stopConversation } from "./runtime";
import { messagePreview } from "@/lib/shared/preview";
import { roomConversationId, runRoom } from "./rooms";
import { ensureBuiltinSkills } from "./skills";
import { ensureSampleSpreadsheet } from "./spreadsheet";
import { recoverInterruptedRunsOnBoot } from "./executor";
import { createScheduledWorkflow, ensureSchedulerStarted } from "./scheduler";
import { DEFAULT_CONTROLLED_POLICY } from "./security";

export { InputError };

const g = globalThis as unknown as { __opencrewbotBoot?: Promise<void> };

export function boot(): Promise<void> {
  g.__opencrewbotBoot ??= (async () => {
    await sweepInterrupted();
    await recoverInterruptedRunsOnBoot();
    await ensureBuiltinSkills();
    ensureSampleSpreadsheet();
    await seed();
    await upgradeMockBotsToLiveDefault();
    ensureSchedulerStarted();
  })();
  return g.__opencrewbotBoot;
}

/** If seeded bots were saved while offline, on local Ollama, or with a retired/unavailable model ID, upgrade them cleanly. */
async function upgradeMockBotsToLiveDefault() {
  const liveDefault = await bestAvailableModelId();
  if (liveDefault === "mock/scripted") return;
  const isCloud = !liveDefault.startsWith("ollama/");
  const bots = await store.listBots();
  const allDefaultable = bots.every(
    (b) =>
      b.model === "mock/scripted" ||
      b.model === "mock" ||
      b.model.startsWith("ollama/") ||
      b.model === "groq/llama-3.3-70b-versatile" ||
      b.model === "google/gemini-3-flash-preview",
  );
  for (const bot of bots) {
    const healthy = await isSavedBotModelHealthy(bot.model);
    if (bot.model === "mock/scripted" || bot.model === "mock" || !healthy || (isCloud && allDefaultable)) {
      await store.saveBot({ ...bot, model: liveDefault });
    }
  }
}

/** Switch all agents to the highest-priority active live model (returns the selected model ID). */
export async function applyBestLiveModelToAllBots(): Promise<{ modelId: string; updated: number }> {
  const modelId = await bestAvailableModelId();
  if (modelId === "mock/scripted") return { modelId, updated: 0 };
  const bots = await store.listBots();
  let updated = 0;
  for (const bot of bots) {
    if (bot.model !== modelId) {
      await store.saveBot({ ...bot, model: modelId });
      updated += 1;
    }
  }
  if (updated > 0) publish({ type: "bots-changed" });
  return { modelId, updated };
}

async function sweepInterrupted() {
  const client = await store.db();
  const rows = await client.execute(`SELECT data FROM messages WHERE data LIKE '%"status":"streaming"%'`);
  for (const r of rows.rows) {
    const m = JSON.parse(String(r.data)) as ChatMessage;
    if (m.status !== "streaming") continue;
    m.status = "stopped";
    m.error = "Interrupted by a server restart.";
    for (const p of m.parts) if (p.kind === "tool" && (p.status === "running" || p.status === "awaiting-approval")) p.status = "denied";
    await store.saveMessage(m);
  }
}

const SEED_MARKER = join(DATA_DIR, ".seeded_v2");

async function seed() {
  if (existsSync(SEED_MARKER)) return;
  const existingBots = await store.listBots();
  if (existingBots.length >= 8) {
    writeFileSync(SEED_MARKER, new Date().toISOString());
    return;
  }

  const defaultModel = await bestAvailableModelId();
  const baseTools = { webSearch: true, memory: true, codeMode: false, browser: false, askUser: true, dataAnalysis: false, files: true };

  // Seed 8 specialized MeetUniversity-ready workforce agents (exceeding Acceptance Criteria >= 8)
  const atlas = await createBot({
    name: "Atlas",
    title: "Chief of Staff",
    description: "Decomposes complex goals into parallel task plans, delegates across specialists, and consolidates deliverables.",
    instructions:
      "You are Chief of Staff. Break down multi-faceted requests into clear parallel and dependent tasks, assign the right teammates, resolve blockers, and synthesize verified findings into executive deliverables.",
    emoji: "🧭",
    color: "#6366F1",
    model: defaultModel,
    tools: { ...baseTools, codeMode: true, dataAnalysis: true },
    skills: ["presentation-creation", "market-research", "financial-modelling"],
    connections: ["native:github", "native:slack", "native:notion", "native:gmail"],
    approval: "ask",
    isChiefOfStaff: true,
    expectedOutputFormat: "Executive summary, comparison tables, action plan, and verified source citations.",
    pinned: true,
  });

  const scout = await createBot({
    name: "Scout",
    title: "Market Intelligence",
    description: "Researches markets, competitors, pricing, and positioning with live web citations.",
    instructions:
      "Always search and verify live web sources before answering. Present evidence-backed competitor comparisons with exact URLs and highlight positioning whitespace.",
    emoji: "🔭",
    color: "#0EA5E9",
    model: defaultModel,
    tools: { ...baseTools, codeMode: true },
    skills: ["market-research", "competitor-analysis"],
    connections: [],
    approval: "controlled",
    controlledPolicy: { ...DEFAULT_CONTROLLED_POLICY },
    expectedOutputFormat: "Structured findings with URLs and competitor matrix.",
    pinned: true,
  });

  const quill = await createBot({
    name: "Quill",
    title: "Campaign & Content",
    description: "Crafts targeted marketing campaigns, 30-day content calendars, decks, and outreach copy.",
    instructions:
      "Write sharp, audience-specific campaigns and copy. Respect brand voice and user preferences in MEMORY.md. Always use email_draft first before proposing email_send.",
    emoji: "✒️",
    color: "#EC4899",
    model: defaultModel,
    tools: { ...baseTools, webSearch: false },
    skills: ["email-drafting", "presentation-creation"],
    connections: ["native:gmail"],
    approval: "ask",
    expectedOutputFormat: "Campaign strategy, creative concepts, 30-day calendar table, and sample drafts.",
    pinned: false,
  });

  const pulse = await createBot({
    name: "Pulse",
    title: "Business & Data Analyst",
    description: "Parses sales spreadsheets (CSV/XLSX), calculates conversion bottlenecks, and builds SVG charts.",
    instructions:
      "Always run analyze_spreadsheet and generate_chart before reporting numbers. Quantify funnel drop-offs, segment performance, ROAS/CAC, and revenue impact accurately.",
    emoji: "📊",
    color: "#10B981",
    model: defaultModel,
    tools: { ...baseTools, webSearch: false, codeMode: true, dataAnalysis: true },
    skills: ["data-analysis", "financial-modelling"],
    connections: [],
    approval: "controlled",
    controlledPolicy: { ...DEFAULT_CONTROLLED_POLICY },
    expectedOutputFormat: "KPI summary, funnel & segment breakdown tables, SVG chart references, and prioritized recommendations.",
    pinned: false,
  });

  const forge = await createBot({
    name: "Forge",
    title: "Principal Engineer",
    description: "Inspects GitHub repositories, diagnoses technical issues, and prepares prioritized development plans.",
    instructions:
      "Inspect real repository files and open issues via github_inspect_repo and github_read_file. Categorize technical defects by severity and request approval before creating issues or modifying state.",
    emoji: "🛠️",
    color: "#F59E0B",
    model: defaultModel,
    tools: { ...baseTools, codeMode: true },
    skills: ["code-review"],
    connections: ["native:github"],
    approval: "ask",
    expectedOutputFormat: "Repository snapshot, severity-ranked issues, prioritized roadmap, and proposed changes.",
    pinned: false,
  });

  const relay = await createBot({
    name: "Relay",
    title: "Growth & Partnerships",
    description: "Builds student/school lead generation pipelines, ICP playbooks, and partner outreach.",
    instructions:
      "Design scalable student and K-12 school partnership funnels. Never send external emails or Slack messages without approval.",
    emoji: "📣",
    color: "#8B5CF6",
    model: defaultModel,
    tools: { ...baseTools },
    skills: ["lead-generation", "email-drafting"],
    connections: ["native:gmail", "native:slack"],
    approval: "ask",
    expectedOutputFormat: "ICP criteria, channel playbook, and qualification checklist.",
    pinned: false,
  });

  const verifier = await createBot({
    name: "Verifier",
    title: "Quality & Risk Auditor",
    description: "Challenges teammate assumptions, verifies data & citations, and audits security compliance.",
    instructions:
      "Scrutinize claims from upstream teammates. Flag unverified numbers, weak logic, or missing evidence, and ensure sensitive actions are gated by human approval.",
    emoji: "🛡️",
    color: "#EF4444",
    model: defaultModel,
    tools: { ...baseTools, codeMode: true },
    skills: ["competitor-analysis", "code-review"],
    connections: ["native:github"],
    approval: "controlled",
    controlledPolicy: { ...DEFAULT_CONTROLLED_POLICY },
    expectedOutputFormat: "Verification checklist, flagged discrepancies, and sign-off status.",
    pinned: false,
  });

  const sentinel = await createBot({
    name: "Sentinel",
    title: "Automation Ops",
    description: "Runs recurring intelligence routines, weekly business summaries, and repository health checks.",
    instructions:
      "Execute scheduled monitoring tasks concisely, compare changes against Shared Project Memory, and highlight deltas requiring leadership attention.",
    emoji: "⏱️",
    color: "#14B8A6",
    model: defaultModel,
    tools: { ...baseTools, dataAnalysis: true },
    skills: ["market-research", "competitor-analysis", "data-analysis"],
    connections: ["native:slack", "native:notion"],
    approval: "controlled",
    controlledPolicy: { ...DEFAULT_CONTROLLED_POLICY },
    expectedOutputFormat: "Delta summary, key alerts, and recommended follow-ups.",
    pinned: false,
  });

  // Seed 4 specialized collaboration rooms (exceeding Acceptance Criteria >= 4)
  const execRoom = await createRoom({
    name: "Executive HQ",
    topic: "MeetUniversity company-wide orchestration (Aspirations, Study Abroad, School Partnerships)",
    emoji: "🏛️",
    memberIds: [atlas.id, scout.id, pulse.id, quill.id, forge.id, relay.id, verifier.id],
    leadId: atlas.id,
    responder: "chief_of_staff",
    projectId: "meetuniversity",
    pinned: true,
  });

  const intelRoom = await createRoom({
    name: "Market Intelligence",
    topic: "Competitor landscape, pricing intelligence, and positioning",
    emoji: "🔎",
    memberIds: [atlas.id, scout.id, pulse.id, verifier.id, sentinel.id],
    leadId: scout.id,
    responder: "chief_of_staff",
    projectId: "meetuniversity",
    pinned: false,
  });

  await createRoom({
    name: "Marketing Studio",
    topic: "Aspirations Class 11 campaigns, student outreach, and 30-day content calendars",
    emoji: "🎬",
    memberIds: [atlas.id, quill.id, scout.id, relay.id],
    leadId: quill.id,
    responder: "chief_of_staff",
    projectId: "meetuniversity",
    pinned: false,
  });

  await createRoom({
    name: "Engineering Lab",
    topic: "GitHub repository audits, technical issues, and architecture roadmap",
    emoji: "⚙️",
    memberIds: [atlas.id, forge.id, verifier.id],
    leadId: forge.id,
    responder: "chief_of_staff",
    projectId: "meetuniversity",
    pinned: false,
  });

  // Seed shared MeetUniversity project memory with initial context
  ensureInitialSharedMemory(execRoom.id, execRoom.name, "meetuniversity");
  ensureInitialSharedMemory(intelRoom.id, intelRoom.name, "meetuniversity");

  // Seed 1 sample autonomous routine (Demo 5) ready to run manually or enable on schedule
  await createScheduledWorkflow({
    name: "MeetUniversity Weekly Competitor Monitor",
    description: "Monitors edtech & study-abroad competitors (Yocket, Leverage Edu, Shiksha, Mindler, Collegedunia) and produces an executive delta report.",
    targetConversationId: roomConversationId(intelRoom.id),
    prompt:
      "Run competitor monitoring for MeetUniversity (Aspirations, Study Abroad, School Partnerships). Identify latest competitor offers, pricing signals, and strategic opportunities.",
    schedule: "weekly",
    enabled: false,
  });

  writeFileSync(SEED_MARKER, new Date().toISOString());
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "bot";
}

async function uniqueHandle(wanted: string, exceptId?: string): Promise<string> {
  const taken = new Set((await store.listBots()).filter((b) => b.id !== exceptId).map((b) => b.handle));
  const base = slug(wanted);
  let handle = base;
  for (let n = 2; taken.has(handle) || ["everyone", "all"].includes(handle); n++) handle = `${base}${n}`;
  return handle;
}

function validateBot(input: Partial<BotInput>) {
  if (input.name !== undefined && !input.name.trim()) throw new InputError("A bot needs a name.");
  if (input.name && input.name.length > 40) throw new InputError("Keep the name under 40 characters.");
  if (input.instructions && input.instructions.length > 8000) throw new InputError("Instructions are limited to 8,000 characters.");
}

export async function createBot(input: BotInput): Promise<Bot> {
  validateBot(input);
  const bot: Bot = {
    ...input,
    id: randomUUID().slice(0, 8),
    name: input.name.trim(),
    connections: input.connections ?? [],
    skills: input.skills ?? [],
    fallbackModels: input.fallbackModels ?? [],
    handle: await uniqueHandle(input.handle || input.name),
    createdAt: new Date().toISOString(),
  };
  await store.saveBot(bot);
  writeMemory(bot.id, `# ${bot.name}'s memory\n\n## User Preferences\n\n## Key Decisions\n\n`);
  publish({ type: "bots-changed" });
  return bot;
}

export async function updateBot(id: string, patch: Partial<BotInput>): Promise<Bot> {
  const bot = await store.getBot(id);
  if (!bot) throw new InputError("That bot doesn't exist.");
  validateBot(patch);
  const next: Bot = {
    ...bot,
    ...patch,
    id: bot.id,
    createdAt: bot.createdAt,
    tools: { ...bot.tools, ...(patch.tools ?? {}) },
    skills: patch.skills ?? bot.skills,
    fallbackModels: patch.fallbackModels ?? bot.fallbackModels,
    handle: patch.handle !== undefined || patch.name !== undefined ? await uniqueHandle(patch.handle || patch.name || bot.handle, id) : bot.handle,
  };
  await store.saveBot(next);
  await resetBot(id);
  publish({ type: "bots-changed" });
  return next;
}

export async function deleteBot(id: string): Promise<void> {
  await stopConversation(`dm:${id}`);
  await resetBot(id);
  await store.deleteBotRow(id);
  await store.clearMessages(`dm:${id}`);
  for (const room of await store.listRooms()) {
    if (!room.memberIds.includes(id)) continue;
    const memberIds = room.memberIds.filter((m) => m !== id);
    await store.saveRoom({ ...room, memberIds, leadId: room.leadId === id ? (memberIds[0] ?? null) : room.leadId });
  }
  deleteWorkspace(id);
  publish({ type: "bots-changed" });
  publish({ type: "rooms-changed" });
}

async function cleanRoomInput<T extends Partial<RoomInput>>(input: T): Promise<T> {
  if (input.name !== undefined && !input.name.trim()) throw new InputError("A room needs a name.");
  if (input.memberIds) {
    const known = new Set((await store.listBots()).map((b) => b.id));
    input.memberIds = [...new Set(input.memberIds)].filter((id) => known.has(id));
  }
  return input;
}

export async function createRoom(input: RoomInput): Promise<Room> {
  const clean = await cleanRoomInput(input);
  const id = randomUUID().slice(0, 8);
  const room: Room = {
    ...clean,
    id,
    name: clean.name.trim(),
    projectId: clean.projectId?.trim() || id,
    leadId: clean.leadId && clean.memberIds.includes(clean.leadId) ? clean.leadId : (clean.memberIds[0] ?? null),
    createdAt: new Date().toISOString(),
  };
  await store.saveRoom(room);
  ensureInitialSharedMemory(room.id, room.name, room.projectId);
  publish({ type: "rooms-changed" });
  return room;
}

export async function updateRoom(id: string, patch: Partial<RoomInput>): Promise<Room> {
  const room = await store.getRoom(id);
  if (!room) throw new InputError("That room doesn't exist.");
  const clean = await cleanRoomInput(patch);
  const next: Room = { ...room, ...clean, id: room.id, createdAt: room.createdAt };
  if (!next.leadId || !next.memberIds.includes(next.leadId)) next.leadId = next.memberIds[0] ?? null;
  await store.saveRoom(next);
  publish({ type: "rooms-changed" });
  return next;
}

export async function deleteRoom(id: string): Promise<void> {
  const conversationId = roomConversationId(id);
  await stopConversation(conversationId);
  await store.deleteRoomRow(id);
  await store.clearMessages(conversationId);
  publish({ type: "rooms-changed" });
}

function parseConversation(conversationId: ConversationId): { kind: "dm" | "room"; id: string } {
  const [kind, id] = conversationId.split(":");
  if ((kind !== "dm" && kind !== "room") || !id) throw new InputError("Unknown conversation.");
  return { kind, id };
}

export async function sendMessage(conversationId: ConversationId, text: string): Promise<ChatMessage> {
  const content = text.trim();
  if (!content) throw new InputError("Type a message first.");
  if (content.length > 20000) throw new InputError("Messages are limited to 20,000 characters.");
  const { kind, id } = parseConversation(conversationId);

  const bot = kind === "dm" ? await store.getBot(id) : null;
  const room = kind === "room" ? await store.getRoom(id) : null;
  if (kind === "dm" && !bot) throw new InputError("That bot doesn't exist.");
  if (kind === "room" && !room) throw new InputError("That room doesn't exist.");
  if (room && room.memberIds.length === 0) throw new InputError("Add at least one bot to this room first.");

  const message: ChatMessage = {
    id: randomUUID(),
    conversationId,
    role: "user",
    createdAt: new Date().toISOString(),
    status: "done",
    parts: [{ kind: "text", text: content }],
  };
  await store.saveMessage(message);
  await store.markRead(conversationId);
  publish({ type: "message", message });

  if (bot) void runTurn({ bot, conversationId, content }).catch(() => {});
  if (room) void runRoom(room, message).catch(() => {});
  return message;
}

export async function clearConversation(conversationId: ConversationId): Promise<void> {
  parseConversation(conversationId);
  await stopConversation(conversationId);
  await store.clearMessages(conversationId);
  await store.bumpGeneration(conversationId);
  forgetConversation(conversationId);
}

export async function summaries(): Promise<ConversationSummary[]> {
  const [bots, rooms, last, unread] = await Promise.all([store.listBots(), store.listRooms(), store.lastMessages(), store.unreadCounts()]);
  const names = new Map(bots.map((b) => [b.id, b.name]));
  const ids = [...bots.map((b) => `dm:${b.id}`), ...rooms.map((r) => roomConversationId(r.id))];
  return ids.map((id) => {
    const m = last.get(id);
    return {
      id,
      running: runningBots(id),
      unread: unread.get(id) ?? 0,
      lastMessage: m
        ? {
            text: messagePreview(m),
            createdAt: m.createdAt,
            author: m.role === "user" ? "You" : (names.get(m.botId ?? "") ?? "Bot"),
          }
        : undefined,
    };
  });
}

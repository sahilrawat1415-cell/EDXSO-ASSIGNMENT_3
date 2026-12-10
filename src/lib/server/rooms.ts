// Group rooms: route messages to Chief of Staff (DAG orchestration), @mentions,
// Jev decision router, lead fallback, or @everyone—with strict handoff loop prevention.
import type { Bot, ChatMessage, Room, RouteNote } from "@/lib/shared/types";
import { listBots, listMessages } from "./db";
import { pickResponders } from "./jev";
import { orchestrateRoomGoal, shouldUseChiefOfStaff } from "./orchestrator";
import { runTurn, stopEpochOf } from "./runtime";

export function roomConversationId(roomId: string) {
  return `room:${roomId}`;
}

export function messageText(message: ChatMessage): string {
  return message.parts
    .filter((p) => p.kind === "text")
    .map((p) => (p as { text: string }).text)
    .join("\n")
    .trim();
}

function mentionsIn(text: string, members: Bot[]): Bot[] {
  const handles = new Set([...text.matchAll(/@([a-z0-9_-]+)/gi)].map((m) => m[1].toLowerCase()));
  return members.filter((b) => handles.has(b.handle) || handles.has(b.name.toLowerCase()));
}

function authorName(message: ChatMessage, bots: Map<string, Bot>): string {
  if (message.role === "user") return "Person";
  return bots.get(message.botId ?? "")?.name ?? "A former member";
}

function catchUp(history: ChatMessage[], bot: Bot, bots: Map<string, Bot>): string[] {
  let start = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].botId === bot.id && history[i].role === "bot") {
      start = i + 1;
      break;
    }
  }
  return history
    .slice(start)
    .filter((m) => m.role !== "notice" && m.status !== "streaming")
    .slice(-30)
    .map((m) => `${authorName(m, bots)}: ${messageText(m) || "(no text)"}`);
}

function roomPrompt(room: Room, bot: Bot, members: Bot[], lines: string[], handoff: boolean): string {
  const roster = members
    .map((b) => `- ${b.name} (@${b.handle})${b.title ? `, ${b.title}` : ""}${b.id === bot.id ? " (you)" : ""}`)
    .join("\n");
  return [
    `[Group room "${room.name}"${room.topic ? `, topic: ${room.topic}` : ""}]`,
    `Members:\n${roster}`,
    `New in the room since your last message:\n${lines.join("\n") || "(nothing new)"}`,
    "---",
    handoff
      ? `A teammate @mentioned you. Complete the delegated subtask cleanly as ${bot.name}.`
      : `Reply to the latest message as ${bot.name}.`,
    "Add only your contribution; do not repeat teammates. To hand off to a teammate, @mention their handle.",
  ].join("\n\n");
}

async function decideResponders(room: Room, members: Bot[], text: string, history: ChatMessage[], bots: Map<string, Bot>) {
  const lead = members.find((b) => b.id === room.leadId) ?? members[0];
  if (/@(everyone|all)\b/i.test(text) || room.responder === "everyone") {
    return { bots: members, route: { by: "everyone" } as RouteNote };
  }
  const mentioned = mentionsIn(text, members);
  if (mentioned.length) return { bots: mentioned, route: { by: "mention" } as RouteNote };
  if (room.responder === "auto") {
    const lines = history.slice(-9, -1).map((m) => `${authorName(m, bots)}: ${messageText(m).slice(0, 300)}`);
    const pick = await pickResponders(room, members, lines, text);
    if (pick) {
      return {
        bots: members.filter((b) => pick.botIds.includes(b.id)),
        route: { by: "jev", confidence: pick.confidence } as RouteNote,
      };
    }
  }
  return { bots: lead ? [lead] : [], route: { by: "lead" } as RouteNote };
}

export async function runRoom(room: Room, userMessage: ChatMessage): Promise<void> {
  const allBots = await listBots();
  const bots = new Map(allBots.map((b) => [b.id, b]));
  const members = room.memberIds.map((id) => bots.get(id)).filter((b): b is Bot => Boolean(b));
  if (!members.length) return;

  const text = messageText(userMessage);
  const mentioned = mentionsIn(text, members);
  const isEveryone = /@(everyone|all)\b/i.test(text) || room.responder === "everyone";

  if (!isEveryone && shouldUseChiefOfStaff(room, text, mentioned.length > 0)) {
    await orchestrateRoomGoal(room, text, { conversationId: roomConversationId(room.id) });
    return;
  }

  const conversationId = roomConversationId(room.id);
  const epoch = stopEpochOf(conversationId);
  const history = await listMessages(conversationId, 60);
  const { bots: responders, route } = await decideResponders(room, members, text, history, bots);

  const maxHandoffs = room.maxHandoffs ?? 4;
  const visitedEdges = new Set<string>();
  const queue: Array<{ bot: Bot; route: RouteNote; depth: number }> = responders.map((bot) => ({ bot, route, depth: 0 }));

  // Parallel first wave if @everyone or multi-mention; sequential handoffs with loop guard
  if (responders.length > 1) {
    await Promise.all(
      responders.map((bot) =>
        runTurn({
          bot,
          conversationId,
          content: roomPrompt(room, bot, members, catchUp(history, bot, bots), false),
          route,
        }),
      ),
    );
    return;
  }

  while (queue.length && stopEpochOf(conversationId) === epoch) {
    const { bot, route: note, depth } = queue.shift()!;
    const transcript = await listMessages(conversationId, 60);
    const reply = await runTurn({
      bot,
      conversationId,
      content: roomPrompt(room, bot, members, catchUp(transcript, bot, bots), note.by === "handoff"),
      route: note,
    });
    if (!reply || reply.status !== "done" || depth >= maxHandoffs) continue;

    for (const next of mentionsIn(messageText(reply), members)) {
      const edge = `${bot.id}->${next.id}`;
      if (next.id === bot.id || visitedEdges.has(edge) || queue.some((q) => q.bot.id === next.id)) continue;
      visitedEdges.add(edge);
      queue.push({ bot: next, route: { by: "handoff" }, depth: depth + 1 });
    }
  }
}

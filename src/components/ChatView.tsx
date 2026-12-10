"use client";

import clsx from "clsx";
import { ArrowLeft, ArrowUp, AtSign, Eraser, GitBranch, MonitorPlay, MoreHorizontal, NotebookPen, PanelRight, Play, Plus, ShieldAlert, Square } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client/api";
import type { Bot, ChatMessage, Room } from "@/lib/shared/types";
import { useApp } from "./OpenCrewBotApp";
import { MessageItem } from "./Message";
import { Menu } from "./Sidebar";
import { BotAvatar, IconButton, RoomAvatar, StatusChip } from "./ui";

function useClear(conversationId: string) {
  const { dispatch, toast } = useApp();
  return async () => {
    if (!window.confirm("Clear this chat? Persistent MEMORY.md files are kept.")) return;
    try {
      await api.clear(conversationId);
      dispatch({ type: "cleared", id: conversationId });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't clear chat.");
    }
  };
}

function TopBar({ bot, room, members, running }: { bot?: Bot; room?: Room; members: Bot[]; running: string[] }) {
  const { state, open, setView, inspector, setInspector } = useApp();
  const [menu, setMenu] = useState(false);
  const conversationId = bot ? `dm:${bot.id}` : `room:${room!.id}`;
  const clear = useClear(conversationId);
  const browserBotId = bot ? (state.liveViews[bot.id] ? bot.id : undefined) : [...running, ...members.map((m) => m.id)].find((id) => state.liveViews[id]);
  const pendingApprovals = state.approvals.filter((a) => a.status === "pending").length;

  const openTab = (tab: "details" | "memory" | "browser" | "members" | "settings") => setInspector({ open: true, tab });

  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line bg-side px-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <IconButton label="Back" className="md:hidden" onClick={() => open(null)}>
          <ArrowLeft size={16} />
        </IconButton>
        {bot ? <BotAvatar bot={bot} size={26} /> : <RoomAvatar colors={members.map((m) => m.color)} size={26} />}
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-display truncate text-[15px] font-bold text-ink">{bot?.name ?? room?.name}</span>
            {room && <StatusChip tone="indigo">{room.responder === "chief_of_staff" ? "Chief of Staff" : room.responder}</StatusChip>}
            {running.length > 0 && <StatusChip tone="green">Working</StatusChip>}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        {pendingApprovals > 0 && (
          <button
            onClick={() => setView("approvals")}
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-warn bg-warn-soft px-2.5 text-[12.5px] font-medium text-[#B45309] cursor-pointer"
          >
            <ShieldAlert size={14} /> {pendingApprovals} Approval{pendingApprovals === 1 ? "" : "s"}
          </button>
        )}
        {browserBotId && (
          <button
            onClick={() => (bot ? openTab("browser") : open(`dm:${browserBotId}`))}
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-accent/30 bg-accent-soft px-2.5 text-[12.5px] font-medium text-accent cursor-pointer"
          >
            <MonitorPlay size={14} /> Live browser
          </button>
        )}
        <div className="relative">
          <IconButton label="More" onClick={() => setMenu((m) => !m)}>
            <MoreHorizontal size={17} />
          </IconButton>
          {menu && (
            <Menu
              className="top-10 right-0"
              onClose={() => setMenu(false)}
              items={[
                { label: "Memory", icon: <NotebookPen size={14} />, onClick: () => openTab("memory") },
                ...(bot ? [{ label: "Browser", icon: <MonitorPlay size={14} />, onClick: () => openTab("browser") }] : []),
                { label: "Clear chat", icon: <Eraser size={14} />, onClick: clear, danger: true },
              ]}
            />
          )}
        </div>
        <IconButton
          label={inspector.open ? "Hide inspector" : "Show inspector"}
          onClick={() => setInspector({ open: !inspector.open, tab: bot ? "details" : "members" })}
        >
          <PanelRight size={17} />
        </IconButton>
      </div>
    </div>
  );
}

function EmptyState({ bot, room, members, onPick }: { bot?: Bot; room?: Room; members: Bot[]; onPick: (text: string) => void }) {
  const suggestions = bot
    ? bot.tools.dataAnalysis
      ? ["Analyze meetuniversity_sales_sample.csv for conversion bottlenecks and segment revenue", "remember that I prefer ROI tables before prose"]
      : bot.skills.includes("code-review")
        ? ["Inspect GitHub repository Studio1-OSS/OpenCrewBot and list top technical issues", "remember that I want security issues prioritized first"]
        : ["Search for MeetUniversity and summarize their 3 product lines", "remember that I prefer concise executive bullets", "ask me something"]
    : [
        "Evaluate a new B2B SaaS product launch: competitor pricing, target ICP, 30-day launch campaign, and revenue funnel assumptions.",
        "Research the competitive landscape for MeetUniversity (Aspirations, Study Abroad, School Partnerships) with pricing, positioning, comparison table, and strategic opportunities.",
        "Create a marketing campaign targeting Class 11 students for MeetUniversity Aspirations with audience research, creative concepts, and a 30-day content calendar.",
        "Analyze meetuniversity_sales_sample.csv (or any uploaded CSV/XLSX) to identify conversion bottlenecks, segment performance, and revenue recommendations.",
      ];

  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center px-6 py-12 text-center">
      {bot ? <BotAvatar bot={bot} size={72} /> : <RoomAvatar colors={members.map((m) => m.color)} size={72} />}
      <h2 className="font-display mt-4 text-[24px] font-bold text-ink">{bot?.name ?? room?.name}</h2>
      <p className="mt-1.5 max-w-lg text-[14.5px] leading-relaxed text-mute">
        {bot ? bot.description : room?.topic || "Multi-agent collaboration room."}
      </p>
      <div className="mt-6 grid w-full gap-2 text-left">
        {suggestions.map((s) => (
          <button
            key={s}
            onClick={() => onPick(s)}
            className="genesis-card genesis-card-interactive px-4 py-3 text-[13.5px] text-ink cursor-pointer"
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

function readDraft(conversationId: string): string {
  try {
    return sessionStorage.getItem(`draft:${conversationId}`) ?? "";
  } catch {
    return "";
  }
}

function Composer({
  conversationId,
  name,
  members,
  running,
  prefill,
}: {
  conversationId: string;
  name: string;
  members: Bot[];
  running: boolean;
  prefill?: string;
}) {
  const { toast } = useApp();
  const [text, setText] = useState(() => prefill ?? readDraft(conversationId));
  const [mention, setMention] = useState<{ query: string; start: number } | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [plusMenu, setPlusMenu] = useState(false);
  const [sending, setSending] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const clear = useClear(conversationId);

  useEffect(() => {
    try {
      if (text) sessionStorage.setItem(`draft:${conversationId}`, text);
      else sessionStorage.removeItem(`draft:${conversationId}`);
    } catch {
      // ignore
    }
  }, [text, conversationId]);

  useEffect(() => {
    if (prefill) ref.current?.focus();
  }, [prefill]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  const options = mention
    ? [...members, { id: "everyone", name: "everyone", handle: "everyone", title: "All members", color: "#6366F1" } as Bot].filter(
        (m) => m.handle.startsWith(mention.query.toLowerCase()) || m.name.toLowerCase().startsWith(mention.query.toLowerCase()),
      )
    : [];

  const updateMention = (value: string, caret: number) => {
    if (!members.length) return setMention(null);
    const match = value.slice(0, caret).match(/(^|\s)@([a-z0-9_-]*)$/i);
    setMention(match ? { query: match[2], start: caret - match[2].length - 1 } : null);
    setHighlight(0);
  };

  const pickMention = (handle: string) => {
    if (!mention) return;
    const el = ref.current;
    const caret = el?.selectionStart ?? text.length;
    setText(`${text.slice(0, mention.start)}@${handle} ${text.slice(caret)}`);
    setMention(null);
    requestAnimationFrame(() => {
      const pos = mention.start + handle.length + 2;
      el?.setSelectionRange(pos, pos);
      el?.focus();
    });
  };

  const startMention = () => {
    const el = ref.current;
    const next = `${text}${text && !text.endsWith(" ") ? " " : ""}@`;
    setText(next);
    setMention({ query: "", start: next.length - 1 });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next.length, next.length);
    });
  };

  const send = async () => {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    try {
      await api.send(conversationId, value);
      setText("");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't send.");
    } finally {
      setSending(false);
      ref.current?.focus();
    }
  };

  const stop = async () => {
    try {
      await api.stop(conversationId);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't stop.");
    }
  };

  return (
    <div className="shrink-0 border-t border-line bg-side px-4 py-3">
      <div className="relative mx-auto max-w-[820px]">
        {mention && options.length > 0 && (
          <ul role="listbox" className="absolute bottom-full left-0 mb-2 w-72 rounded-[8px] border border-line bg-raised p-1.5 shadow-lg">
            {options.map((m, i) => (
              <li key={m.id} role="option" aria-selected={i === highlight}>
                <button
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pickMention(m.handle);
                  }}
                  className={clsx("flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-left text-[13.5px] cursor-pointer", i === highlight ? "bg-active" : "hover:bg-hover")}
                >
                  <BotAvatar bot={m} size={24} />
                  <span className="font-medium text-ink">@{m.handle}</span>
                  <span className="truncate text-[12px] text-mute">{m.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-end gap-2 rounded-[8px] border border-line bg-app p-2 focus-within:border-accent">
          <div className="relative">
            <IconButton label="Actions" onClick={() => setPlusMenu((v) => !v)}>
              <Plus size={17} />
            </IconButton>
            {plusMenu && (
              <Menu
                className="bottom-11 left-0"
                onClose={() => setPlusMenu(false)}
                items={[
                  ...(members.length ? [{ label: "Mention an agent", icon: <AtSign size={14} />, onClick: startMention }] : []),
                  { label: "Clear chat", icon: <Eraser size={14} />, onClick: clear, danger: true },
                ]}
              />
            )}
          </div>
          <textarea
            ref={ref}
            rows={1}
            value={text}
            placeholder={`Instruct ${name}…`}
            aria-label="Message"
            onChange={(e) => {
              setText(e.target.value);
              updateMention(e.target.value, e.target.selectionStart);
            }}
            onKeyDown={(e) => {
              if (mention && options.length) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  return setHighlight((h) => (h + 1) % options.length);
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  return setHighlight((h) => (h - 1 + options.length) % options.length);
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  return pickMention(options[highlight].handle);
                }
                if (e.key === "Escape") return setMention(null);
              }
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            className="max-h-[200px] min-h-[34px] flex-1 resize-none bg-transparent px-1 py-1.5 text-[14.5px] leading-snug text-ink placeholder:text-faint focus:outline-none"
          />
          {running && (
            <IconButton label="Stop" onClick={stop} className="border border-line bg-raised text-ink">
              <Square size={13} fill="currentColor" />
            </IconButton>
          )}
          <button
            type="button"
            aria-label="Send"
            onClick={send}
            disabled={!text.trim() || sending}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-accent text-accent-ink transition-colors hover:bg-accent-hover disabled:bg-raised-2 disabled:text-faint cursor-pointer"
          >
            <ArrowUp size={16} strokeWidth={2.2} />
          </button>
        </div>
      </div>
    </div>
  );
}

function shouldShowAuthor(messages: ChatMessage[], i: number, isRoom: boolean): boolean {
  if (!isRoom) return false;
  const m = messages[i];
  if (m.role !== "bot") return false;
  const prev = messages[i - 1];
  return !prev || prev.role !== "bot" || prev.botId !== m.botId;
}

export function ChatView() {
  const { state, dispatch, toast } = useApp();
  const [prefill, setPrefill] = useState<{ conversationId: string; text: string; n: number } | null>(null);
  const [steerText, setSteerText] = useState("");
  const [steering, setSteering] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const pinnedToBottom = useRef(true);

  const id = state.active;
  const [kind, targetId] = id ? id.split(":") : [null, null];
  const bot = kind === "dm" ? state.bots.find((b) => b.id === targetId) : undefined;
  const room = kind === "room" ? state.rooms.find((r) => r.id === targetId) : undefined;
  const messages = useMemo(() => (id ? state.transcripts[id] : undefined), [id, state.transcripts]);
  const running = (id && state.summaries[id]?.running) || [];
  const members = room ? room.memberIds.map((m) => state.bots.find((b) => b.id === m)).filter((b): b is Bot => Boolean(b)) : [];
  const activeRun = room
    ? state.runs.find((r) => r.roomId === room.id && ["planning", "running", "consolidating", "awaiting_approval", "interrupted"].includes(r.status))
    : undefined;

  const steerRun = async (action: "interrupt" | "resume" | "cancel") => {
    if (!activeRun || steering) return;
    setSteering(true);
    try {
      await api.runAction(activeRun.id, action, action === "interrupt" ? { instruction: steerText.trim() } : undefined);
      if (action === "interrupt") setSteerText("");
      const refreshed = await api.runs();
      dispatch({ type: "runs", runs: refreshed.runs });
      toast(action === "interrupt" ? "Run interrupted and replanned with your instruction." : `Run ${action} applied.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update active run.");
    } finally {
      setSteering(false);
    }
  };

  useEffect(() => {
    pinnedToBottom.current = true;
  }, [id]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinnedToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  if (!id || (!bot && !room)) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <p className="font-display text-[18px] font-bold text-ink">{state.loaded ? "Select a room or agent" : "Loading workforce…"}</p>
        <p className="mt-1.5 max-w-sm text-[14px] text-mute">Choose any collaboration room or specialized agent on the left to start instructing.</p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-app">
      <TopBar bot={bot} room={room} members={members} running={running} />
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinnedToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {messages === undefined ? (
          <p className="px-6 pt-16 text-center text-[14px] text-mute">Loading messages…</p>
        ) : messages.length === 0 ? (
          <EmptyState bot={bot} room={room} members={members} onPick={(text) => setPrefill((p) => ({ conversationId: id, text, n: (p?.n ?? 0) + 1 }))} />
        ) : (
          <div className="mx-auto max-w-[820px] space-y-4 px-4 py-6">
            {messages.map((m, i) => (
              <MessageItem key={m.id} message={m} bot={state.bots.find((b) => b.id === m.botId)} showAuthor={shouldShowAuthor(messages, i, Boolean(room))} />
            ))}
          </div>
        )}
      </div>
      {activeRun && (
        <div className="shrink-0 border-t border-line bg-raised px-4 py-2">
          <div className="mx-auto flex max-w-[820px] flex-wrap items-center gap-2 text-[12.5px]">
            <StatusChip tone={activeRun.status === "interrupted" ? "amber" : "indigo"}>
              Run {activeRun.id} · {activeRun.tasks.filter((t) => t.status === "completed").length}/{activeRun.tasks.length} {activeRun.status}
            </StatusChip>
            <input
              value={steerText}
              onChange={(e) => setSteerText(e.target.value)}
              placeholder="Steer or interrupt active run with new instructions…"
              className="min-w-[200px] flex-1 rounded-[6px] border border-line bg-app px-2.5 py-1 text-[12.5px] text-ink placeholder:text-faint focus:border-accent focus:outline-none"
            />
            <button
              type="button"
              disabled={steering || !steerText.trim()}
              onClick={() => void steerRun("interrupt")}
              className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-line bg-app px-2.5 text-[12px] font-medium text-ink hover:bg-hover disabled:opacity-40 cursor-pointer"
            >
              <GitBranch size={12} /> Interrupt & Adapt
            </button>
            {activeRun.status === "interrupted" ? (
              <button
                type="button"
                disabled={steering}
                onClick={() => void steerRun("resume")}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-accent px-2.5 text-[12px] font-medium text-accent-ink hover:bg-accent-hover disabled:opacity-40 cursor-pointer"
              >
                <Play size={12} /> Resume
              </button>
            ) : (
              <button
                type="button"
                disabled={steering}
                onClick={() => void steerRun("cancel")}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-danger/40 bg-danger-soft px-2.5 text-[12px] font-medium text-danger disabled:opacity-40 cursor-pointer"
              >
                <Square size={11} /> Cancel
              </button>
            )}
          </div>
        </div>
      )}
      <Composer
        key={`${id}:${prefill?.conversationId === id ? prefill.n : 0}`}
        conversationId={id}
        name={bot?.name ?? room?.name ?? ""}
        members={members}
        running={running.length > 0}
        prefill={prefill?.conversationId === id ? prefill.text : undefined}
      />
    </div>
  );
}

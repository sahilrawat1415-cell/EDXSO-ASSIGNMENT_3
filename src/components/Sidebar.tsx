"use client";

import clsx from "clsx";
import { MoreHorizontal, Pin, Plus, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client/api";
import { timeLabel } from "@/lib/client/format";
import type { Bot, ConversationSummary, Room } from "@/lib/shared/types";
import { useApp } from "./OpenCrewBotApp";
import { BotAvatar, IconButton, Mascot, RoomAvatar, StatusChip } from "./ui";

type Row =
  | { kind: "room"; id: string; room: Room; summary?: ConversationSummary }
  | { kind: "bot"; id: string; bot: Bot; summary?: ConversationSummary };

function useClickOutside(ref: React.RefObject<HTMLElement | null>, onOutside: () => void) {
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOutside();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [ref, onOutside]);
}

export function Menu({
  items,
  onClose,
  className,
}: {
  items: { label: string; onClick: () => void; danger?: boolean; icon?: React.ReactNode }[];
  onClose: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, onClose);
  return (
    <div ref={ref} role="menu" className={clsx("absolute z-40 min-w-48 rounded-[8px] border border-line bg-raised p-1.5 shadow-lg", className)}>
      {items.map((item) => (
        <button
          key={item.label}
          role="menuitem"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
            item.onClick();
          }}
          className={clsx(
            "flex w-full items-center gap-2.5 rounded-[6px] px-3 py-2 text-left text-[13.5px] hover:bg-hover cursor-pointer",
            item.danger ? "text-danger" : "text-ink",
          )}
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>
  );
}

function RowItem({ row }: { row: Row }) {
  const { state, open, setInspector, toast } = useApp();
  const [menu, setMenu] = useState(false);
  const conversationId = `${row.kind === "room" ? "room" : "dm"}:${row.id}`;
  const active = state.active === conversationId;
  const summary = row.summary;
  const running = summary?.running ?? [];
  const name = row.kind === "room" ? row.room.name : row.bot.name;
  const pinned = row.kind === "room" ? row.room.pinned : row.bot.pinned;
  const memberColors =
    row.kind === "room" ? row.room.memberIds.map((id) => state.bots.find((b) => b.id === id)?.color).filter((c): c is string => Boolean(c)) : [];

  const runningNames = running.map((id) => state.bots.find((b) => b.id === id)?.name).filter(Boolean);
  const preview = running.length
    ? row.kind === "room"
      ? `${runningNames.join(", ")} working…`
      : "working…"
    : summary?.lastMessage
      ? `${summary.lastMessage.author === "You" ? "You: " : row.kind === "room" ? `${summary.lastMessage.author}: ` : ""}${summary.lastMessage.text}`
      : row.kind === "room"
        ? `${row.room.memberIds.length} agents · ${row.room.responder === "chief_of_staff" ? "Chief" : row.room.responder}`
        : row.bot.title || row.bot.description;

  const togglePin = async () => {
    try {
      if (row.kind === "room") await api.updateRoom(row.id, { pinned: !pinned });
      else await api.updateBot(row.id, { pinned: !pinned });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't update.");
    }
  };

  const remove = async () => {
    if (!window.confirm(`Delete ${name}?`)) return;
    try {
      if (row.kind === "room") await api.deleteRoom(row.id);
      else await api.deleteBot(row.id);
      if (active) open(null);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't delete.");
    }
  };

  const openWith = (tab: "details" | "memory" | "settings") => {
    open(conversationId);
    setInspector({ open: true, tab });
  };

  const items =
    row.kind === "room"
      ? [
          { label: pinned ? "Unpin" : "Pin to top", onClick: togglePin },
          { label: "Room memory", onClick: () => openWith("memory") },
          { label: "Room settings", onClick: () => openWith("settings") },
          { label: "Delete room", onClick: remove, danger: true },
        ]
      : [
          { label: pinned ? "Unpin" : "Pin to top", onClick: togglePin },
          { label: "Edit agent", onClick: () => openWith("details") },
          { label: "Memory", onClick: () => openWith("memory") },
          { label: "Delete agent", onClick: remove, danger: true },
        ];

  return (
    <li className="group relative">
      <button
        onClick={() => open(conversationId)}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu(true);
        }}
        aria-current={active ? "page" : undefined}
        className={clsx(
          "flex w-full items-center gap-3 rounded-[8px] px-3 py-2.5 text-left transition-colors cursor-pointer",
          active ? "bg-active" : "hover:bg-hover",
        )}
      >
        {row.kind === "room" ? (
          <RoomAvatar colors={memberColors} size={36} busy={running.length > 0} />
        ) : (
          <BotAvatar bot={row.bot} size={36} busy={running.length > 0} />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={clsx("flex min-w-0 items-center gap-1.5 truncate text-[14px] font-medium", active ? "text-accent" : "text-ink")}>
              {name}
              {pinned && <Pin size={11} className="shrink-0 rotate-45 text-faint" aria-label="Pinned" />}
            </span>
            {summary?.lastMessage && !running.length && (
              <span className="shrink-0 text-[11px] text-faint group-hover:opacity-0">{timeLabel(summary.lastMessage.createdAt)}</span>
            )}
          </span>
          <span className="mt-0.5 flex items-center justify-between gap-2">
            <span className={clsx("truncate text-[12.5px]", running.length ? "text-[#047857]" : "text-mute")}>{preview}</span>
            {!!summary?.unread && !active && (
              <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-medium text-accent-ink">
                {summary.unread}
              </span>
            )}
          </span>
        </span>
      </button>
      <IconButton
        label={`More for ${name}`}
        onClick={() => setMenu((m) => !m)}
        className="absolute top-2 right-2 h-7 w-7 bg-raised border border-line opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      >
        <MoreHorizontal size={14} />
      </IconButton>
      {menu && <Menu items={items} onClose={() => setMenu(false)} className="top-10 right-2" />}
    </li>
  );
}

export function Sidebar() {
  const { state, setPanel } = useApp();
  const [query, setQuery] = useState("");
  const [newMenu, setNewMenu] = useState(false);

  const { rooms, bots } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const recency = (r: Row) => r.summary?.lastMessage?.createdAt ?? (r.kind === "room" ? r.room.createdAt : r.bot.createdAt);
    const isPinned = (r: Row) => (r.kind === "room" ? r.room.pinned : r.bot.pinned);

    const roomRows: Row[] = state.rooms
      .map((room) => ({ kind: "room" as const, id: room.id, room, summary: state.summaries[`room:${room.id}`] }))
      .filter((r) => !q || `${r.room.name} ${r.room.topic}`.toLowerCase().includes(q))
      .sort((a, b) => Number(isPinned(b)) - Number(isPinned(a)) || recency(b).localeCompare(recency(a)));

    const botRows: Row[] = state.bots
      .map((bot) => ({ kind: "bot" as const, id: bot.id, bot, summary: state.summaries[`dm:${bot.id}`] }))
      .filter((r) => !q || `${r.bot.name} ${r.bot.title} ${r.bot.handle}`.toLowerCase().includes(q))
      .sort((a, b) => Number(isPinned(b)) - Number(isPinned(a)) || recency(b).localeCompare(recency(a)));

    return { rooms: roomRows, bots: botRows };
  }, [state.rooms, state.bots, state.summaries, query]);

  return (
    <nav aria-label="Rooms and Agents" className="flex h-full w-full flex-col bg-side">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[6px] border border-line bg-app px-2.5 focus-within:border-accent">
          <Search size={14} className="shrink-0 text-faint" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter rooms & agents"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-ink placeholder:text-faint focus:outline-none"
          />
          {query && (
            <button onClick={() => setQuery("")} className="text-faint hover:text-ink cursor-pointer">
              <X size={13} />
            </button>
          )}
        </label>
        <div className="relative">
          <IconButton label="New agent or room" onClick={() => setNewMenu((v) => !v)} className="border border-line bg-raised">
            <Plus size={16} />
          </IconButton>
          {newMenu && (
            <Menu
              className="top-10 right-0"
              onClose={() => setNewMenu(false)}
              items={[
                { label: "New agent (NL Factory)", onClick: () => setPanel({ kind: "new-bot" }), icon: <Mascot color="#6366F1" size={16} /> },
                { label: "New room", onClick: () => setPanel({ kind: "new-room" }), icon: <RoomAvatar colors={["#6366F1", "#10B981"]} size={16} /> },
              ]}
            />
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        <section>
          <div className="mb-1.5 flex items-center justify-between px-2">
            <span className="text-[11px] font-medium tracking-wider text-faint uppercase">Collaboration Rooms</span>
            <StatusChip tone="neutral">{rooms.length}</StatusChip>
          </div>
          <ul className="space-y-0.5">
            {rooms.map((row) => (
              <RowItem key={`room:${row.id}`} row={row} />
            ))}
          </ul>
        </section>

        <section>
          <div className="mb-1.5 flex items-center justify-between px-2">
            <span className="text-[11px] font-medium tracking-wider text-faint uppercase">Workforce Agents</span>
            <StatusChip tone="neutral">{bots.length}</StatusChip>
          </div>
          <ul className="space-y-0.5">
            {bots.map((row) => (
              <RowItem key={`bot:${row.id}`} row={row} />
            ))}
          </ul>
        </section>
      </div>
    </nav>
  );
}

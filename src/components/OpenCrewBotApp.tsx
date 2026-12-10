"use client";

import clsx from "clsx";
import { Menu, Search, Sparkles, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type Dispatch } from "react";
import { api } from "@/lib/client/api";
import { initialState, reducer, type Action, type AppState } from "@/lib/client/store";
import type { ConversationId, ServerEvent } from "@/lib/shared/types";
import { Sidebar } from "./Sidebar";
import { ChatView } from "./ChatView";
import { Inspector } from "./Inspector";
import { NewBotDrawer } from "./BotForms";
import { NewRoomDrawer } from "./RoomForms";
import { ConnectionsPanel } from "./ConnectionsPanel";
import { ApprovalCentre, TaskExecutionDashboard, WorkspaceDashboard } from "./WorkspaceHub";
import {
  IntegrationManagerView,
  MemoryManagerView,
  ModelConfigView,
  ScheduledWorkflowsView,
  SkillsManagerView,
} from "./OperationsHub";
import { Button, IconButton, Mascot, StatusChip } from "./ui";

export type Panel = { kind: "new-bot" } | { kind: "new-room" } | { kind: "connections" } | null;

export type MainView =
  | "workspace"
  | "chat"
  | "tasks"
  | "approvals"
  | "memory"
  | "skills"
  | "integrations"
  | "schedules"
  | "models";

export type InspectorTab = "details" | "memory" | "browser" | "members" | "settings";
export interface InspectorState {
  open: boolean;
  tab: InspectorTab;
}

interface AppContext {
  state: AppState;
  dispatch: Dispatch<Action>;
  view: MainView;
  setView: (v: MainView) => void;
  open: (id: ConversationId | null) => void;
  refresh: () => Promise<void>;
  setPanel: (panel: Panel) => void;
  inspector: InspectorState;
  setInspector: (next: InspectorState) => void;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  toast: (message: string) => void;
}

const Ctx = createContext<AppContext | null>(null);

export function useApp(): AppContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useApp outside OpenCrewBotApp");
  return ctx;
}

const isWide = () => typeof window !== "undefined" && window.matchMedia("(min-width: 1280px)").matches;

function CommandSearchModal({ onClose }: { onClose: () => void }) {
  const { state, open, setView } = useApp();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const q = query.trim().toLowerCase();
  const hits = [
    ...state.rooms
      .filter((r) => !q || `${r.name} ${r.topic}`.toLowerCase().includes(q))
      .map((r) => ({ id: `room:${r.id}`, title: r.name, subtitle: `Room · ${r.topic}`, action: () => { open(`room:${r.id}`); setView("chat"); } })),
    ...state.bots
      .filter((b) => !q || `${b.name} ${b.title} ${b.handle}`.toLowerCase().includes(q))
      .map((b) => ({ id: `bot:${b.id}`, title: b.name, subtitle: `Agent · ${b.title}`, action: () => { open(`dm:${b.id}`); setView("chat"); } })),
    ...state.skills
      .filter((s) => !q || `${s.name} ${s.category}`.toLowerCase().includes(q))
      .map((s) => ({ id: `skill:${s.id}`, title: s.name, subtitle: `Skill · ${s.category}`, action: () => setView("skills") })),
    ...state.runs
      .filter((r) => !q || r.goal.toLowerCase().includes(q) || r.id.toLowerCase().includes(q))
      .slice(0, 5)
      .map((r) => ({ id: `run:${r.id}`, title: `Run ${r.id} (${r.status})`, subtitle: r.goal.slice(0, 72), action: () => setView("tasks") })),
  ].slice(0, 12);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 px-4">
      <button aria-label="Close search" className="absolute inset-0 bg-[#0A0A0A]/25 backdrop-blur-[2px]" onClick={onClose} />
      <div className="relative w-full max-w-xl overflow-hidden rounded-[12px] border border-line bg-side shadow-lg">
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <Search size={16} className="text-faint" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "Enter" && hits[0]) {
                hits[0].action();
                onClose();
              }
            }}
            placeholder="Search agents, rooms, skills, or workflow runs..."
            className="flex-1 bg-transparent text-[14.5px] text-ink placeholder:text-faint focus:outline-none"
          />
          <button onClick={onClose} className="text-faint hover:text-ink cursor-pointer">
            <X size={16} />
          </button>
        </div>
        <ul className="max-h-80 divide-y divide-line overflow-y-auto">
          {hits.map((h) => (
            <li key={h.id}>
              <button
                onClick={() => {
                  h.action();
                  onClose();
                }}
                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-hover cursor-pointer"
              >
                <span className="truncate text-[14px] font-medium text-ink">{h.title}</span>
                <span className="truncate text-[12px] text-mute">{h.subtitle}</span>
              </button>
            </li>
          ))}
          {hits.length === 0 && <li className="px-4 py-6 text-center text-[13px] text-mute">No matching items.</li>}
        </ul>
      </div>
    </div>
  );
}

export function OpenCrewBotApp() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [view, setView] = useState<MainView>("workspace");
  const [panel, setPanel] = useState<Panel>(null);
  const [inspector, setInspectorState] = useState<InspectorState>({ open: true, tab: "details" });
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [toastText, setToastText] = useState<string | null>(null);
  const activeRef = useRef<ConversationId | null>(null);

  useEffect(() => {
    activeRef.current = state.active;
  }, [state.active]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const setInspector = useCallback((next: InspectorState) => {
    setInspectorState(next);
  }, []);

  const toast = useCallback((message: string) => {
    setToastText(message);
    window.setTimeout(() => setToastText((t) => (t === message ? null : t)), 4200);
  }, []);

  const refresh = useCallback(async () => {
    const data = await api.bootstrap();
    dispatch({ type: "bootstrap", ...data });
  }, []);

  const loadTranscript = useCallback(
    async (id: ConversationId) => {
      try {
        const { messages, running } = await api.messages(id);
        dispatch({ type: "transcript", id, messages, running });
      } catch (error) {
        toast(error instanceof Error ? error.message : "Couldn't load messages.");
      }
    },
    [toast],
  );

  const open = useCallback(
    (id: ConversationId | null) => {
      dispatch({ type: "open", id });
      if (id) {
        void loadTranscript(id);
        if (window.location.hash !== `#${id}`) window.history.replaceState(null, "", `#${id}`);
      } else {
        window.history.replaceState(null, "", window.location.pathname);
      }
    },
    [loadTranscript],
  );

  useEffect(() => {
    (async () => {
      try {
        const data = await api.bootstrap();
        dispatch({ type: "bootstrap", ...data });
        const fromHash = decodeURIComponent(window.location.hash.slice(1));
        const ids = new Set(data.conversations.map((c) => c.id));
        if (fromHash && ids.has(fromHash)) {
          open(fromHash);
          setView("chat");
        } else {
          const room = data.rooms.find((r) => r.pinned) ?? data.rooms[0];
          if (room) open(`room:${room.id}`);
        }
        if (!isWide()) setInspectorState({ open: false, tab: "details" });
      } catch (error) {
        toast(error instanceof Error ? error.message : "Couldn't reach the server.");
      }
    })();
  }, [open, toast]);

  useEffect(() => {
    let dropped = false;
    let refetch: number | undefined;
    const source = new EventSource("/api/events");
    source.onopen = () => {
      if (!dropped) return;
      dropped = false;
      void refresh();
      if (activeRef.current) void loadTranscript(activeRef.current);
    };
    source.onerror = () => {
      dropped = true;
    };
    source.onmessage = (e) => {
      const event = JSON.parse(e.data) as ServerEvent;
      dispatch({ type: "event", event });
      if (event.type === "bots-changed" || event.type === "rooms-changed") {
        window.clearTimeout(refetch);
        refetch = window.setTimeout(() => void refresh(), 150);
      }
    };
    return () => source.close();
  }, [refresh, loadTranscript]);

  const activeUnreadMarker = state.active ? state.transcripts[state.active]?.length : 0;
  useEffect(() => {
    if (state.active && document.visibilityState === "visible") void api.read(state.active).catch(() => {});
  }, [state.active, activeUnreadMarker]);

  const pendingApprovals = state.approvals.filter((a) => a.status === "pending").length;

  const navItems: Array<{ id: MainView; label: string; badge?: number }> = [
    { id: "workspace", label: "Workspace" },
    { id: "chat", label: "Chat & Rooms" },
    { id: "tasks", label: "Tasks & History" },
    { id: "approvals", label: "Approvals", badge: pendingApprovals },
    { id: "memory", label: "Memory" },
    { id: "skills", label: "Skills & Data" },
    { id: "integrations", label: "Integrations" },
    { id: "schedules", label: "Schedules" },
    { id: "models", label: "Models & Keys" },
  ];

  const value = useMemo(
    () => ({ state, dispatch, view, setView, open, refresh, setPanel, inspector, setInspector, sidebarOpen, setSidebarOpen, toast }),
    [state, view, open, refresh, inspector, setInspector, sidebarOpen, toast],
  );

  const showInspector = view === "chat" && inspector.open && Boolean(state.active);

  return (
    <Ctx.Provider value={value}>
      <div className="flex h-full w-full flex-col bg-app">
        {/* Genesis Sticky 56px Top Navigation */}
        <header className="sticky top-0 z-30 flex h-[56px] shrink-0 items-center justify-between gap-3 border-b border-line bg-side/90 px-4 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <IconButton label="Navigation menu" className="lg:hidden" onClick={() => setMobileMenuOpen((v) => !v)}>
              <Menu size={18} />
            </IconButton>
            <button onClick={() => setView("workspace")} className="flex items-center gap-2 text-left cursor-pointer">
              <Mascot color="#6366F1" size={28} />
              <span className="font-display text-[16px] font-bold text-ink">OpenCrewBot</span>
              <span className="rounded-[4px] bg-[rgba(32,151,11,0.12)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-brand-green">2.0</span>
            </button>
          </div>

          {/* Desktop Center Navigation */}
          <nav aria-label="Primary sections" className="hidden items-center gap-0.5 overflow-x-auto lg:flex">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => setView(item.id)}
                className={clsx(
                  "inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-[13.5px] font-medium whitespace-nowrap transition-colors cursor-pointer",
                  view === item.id ? "bg-active text-accent" : "text-mute hover:bg-hover hover:text-ink",
                )}
              >
                {item.label}
                {!!item.badge && (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-warn px-1 text-[10.5px] font-medium text-white">
                    {item.badge}
                  </span>
                )}
              </button>
            ))}
          </nav>

          {/* Global ⌘K Search + Status + Primary Action */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => setSearchOpen(true)}
              className="hidden h-8 items-center gap-2 rounded-[12px] border border-line bg-app px-3 text-[12.5px] text-mute hover:border-line-strong sm:inline-flex cursor-pointer"
            >
              <Search size={13} />
              <span>Search…</span>
              <kbd className="rounded-[4px] border border-line bg-side px-1 font-mono text-[10.5px] text-faint">⌘K</kbd>
            </button>
            {state.status && (
              <StatusChip tone={state.status.mock ? "amber" : "brand"} className="hidden md:inline-flex">
                {state.status.mock
                  ? "Mock"
                  : state.status.providers.some((p) => p.configured && p.id !== "ollama")
                    ? state.status.ollamaRunning
                      ? "Cloud + Ollama"
                      : "Cloud Live"
                    : state.status.ollamaRunning
                      ? "Ollama Live"
                      : "Live"}
              </StatusChip>
            )}
            <Button size="sm" variant="primary" onClick={() => setPanel({ kind: "new-bot" })}>
              <Sparkles size={13} /> <span className="hidden sm:inline">New Agent</span>
            </Button>
          </div>
        </header>

        {/* Mobile Nav Drawer */}
        {mobileMenuOpen && (
          <div className="border-b border-line bg-side px-3 py-2 lg:hidden flex flex-wrap gap-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  setView(item.id);
                  setMobileMenuOpen(false);
                }}
                className={clsx(
                  "rounded-[6px] px-2.5 py-1.5 text-[13px] font-medium",
                  view === item.id ? "bg-active text-accent" : "text-mute hover:bg-hover",
                )}
              >
                {item.label}
                {!!item.badge && ` (${item.badge})`}
              </button>
            ))}
          </div>
        )}

        {/* Main Workspace Stage */}
        <div className="min-h-0 flex-1 flex overflow-hidden">
          {view === "chat" ? (
            <div className="flex h-full w-full min-w-0">
              <div
                className={clsx(
                  "h-full shrink-0 border-r border-line",
                  state.active ? "hidden" : "flex w-full",
                  sidebarOpen ? "md:flex md:w-[290px]" : "md:hidden",
                )}
              >
                <Sidebar />
              </div>
              <main className={clsx("relative h-full min-w-0 flex-1", state.active ? "flex" : "hidden md:flex")}>
                <ChatView />
              </main>
              {showInspector && (
                <div className="hidden h-full w-[360px] shrink-0 border-l border-line xl:block">
                  <Inspector />
                </div>
              )}
            </div>
          ) : (
            <main className="h-full w-full overflow-y-auto bg-app">
              {view === "workspace" && <WorkspaceDashboard />}
              {view === "tasks" && <TaskExecutionDashboard />}
              {view === "approvals" && <ApprovalCentre />}
              {view === "memory" && <MemoryManagerView />}
              {view === "skills" && <SkillsManagerView />}
              {view === "integrations" && <IntegrationManagerView />}
              {view === "schedules" && <ScheduledWorkflowsView />}
              {view === "models" && <ModelConfigView />}
            </main>
          )}
        </div>
      </div>

      {panel?.kind === "new-bot" && <NewBotDrawer onClose={() => setPanel(null)} />}
      {panel?.kind === "new-room" && <NewRoomDrawer onClose={() => setPanel(null)} />}
      {panel?.kind === "connections" && <ConnectionsPanel onClose={() => setPanel(null)} />}
      {searchOpen && <CommandSearchModal onClose={() => setSearchOpen(false)} />}

      {toastText && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-[8px] border border-line bg-side px-4 py-2.5 text-[13.5px] font-medium text-ink shadow-lg"
        >
          {toastText}
        </div>
      )}
    </Ctx.Provider>
  );
}

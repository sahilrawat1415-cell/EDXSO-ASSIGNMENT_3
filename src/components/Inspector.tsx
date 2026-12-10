"use client";

import { ExternalLink, Pencil, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { api } from "@/lib/client/api";
import type { Bot, Room } from "@/lib/shared/types";
import { BotForm, MemoryEditor } from "./BotForms";
import { ModelPicker } from "./ModelPicker";
import { RoomForm } from "./RoomForms";
import { useApp, type InspectorTab } from "./OpenCrewBotApp";
import { BotAvatar, Button, IconButton, Mascot, RoomAvatar, StatusChip, Tabs, TagChip, Toggle } from "./ui";
import { useConnections } from "@/lib/client/use-connections";

function BrowserView({ bot }: { bot: Bot }) {
  const { state, toast } = useApp();
  const liveUrl = state.liveViews[bot.id];

  if (liveUrl) {
    return (
      <div className="space-y-2">
        <iframe
          src={liveUrl}
          title={`${bot.name}'s live browser`}
          sandbox="allow-same-origin allow-scripts"
          allow="clipboard-read; clipboard-write"
          className="aspect-[4/3] w-full rounded-[8px] border border-line bg-app"
        />
        <div className="flex items-center justify-between text-[12.5px] text-mute">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-ok" /> Live browser active
          </span>
          <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
            Open <ExternalLink size={12} />
          </a>
        </div>
      </div>
    );
  }

  const turnOn = async () => {
    try {
      await api.updateBot(bot.id, { tools: { ...bot.tools, browser: true } });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't turn browser on.");
    }
  };

  return (
    <div className="flex aspect-[4/3] flex-col items-center justify-center gap-3 rounded-[12px] border border-line bg-app px-6 text-center">
      <Mascot color="#9C9C9C" size={42} asleep />
      <div>
        <p className="text-[14px] font-medium text-ink">{bot.tools.browser ? "Browser idle" : "Browser disabled"}</p>
        <p className="mt-1 text-[12.5px] text-mute">
          {bot.tools.browser
            ? state.status?.keys.browserbase
              ? "Launches on Browserbase when this agent navigates."
              : "Set BROWSERBASE_API_KEY in Models & Keys to launch."
            : "Enable cloud browser access for interactive scraping."}
        </p>
      </div>
      {!bot.tools.browser && (
        <Button size="sm" onClick={turnOn}>
          Enable browser
        </Button>
      )}
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-[8px] border border-line bg-app px-3.5 py-3">
      <h3 className="mb-1.5 text-[11.5px] font-medium tracking-wider text-faint uppercase">{title}</h3>
      {children}
    </section>
  );
}

const TOOL_LABELS: Record<keyof Bot["tools"], string> = {
  webSearch: "Web search",
  memory: "Memory",
  dataAnalysis: "Data analysis",
  files: "Workspace files",
  codeMode: "Code mode",
  browser: "Browser",
  askUser: "Ask user",
};

function BotConnections({ bot }: { bot: Bot }) {
  const { state, setView, toast } = useApp();
  const { options, loading } = useConnections(state.connectionsVersion);
  const [saving, setSaving] = useState<string | null>(null);

  const toggle = async (id: string, on: boolean) => {
    setSaving(id);
    try {
      const connections = on ? [...bot.connections, id] : bot.connections.filter((c) => c !== id);
      await api.updateBot(bot.id, { connections });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't update connections.");
    } finally {
      setSaving(null);
    }
  };

  return (
    <Card title="Connected Services">
      {loading && <p className="text-[12.5px] text-mute">Loading…</p>}
      {!loading && options.length === 0 && (
        <p className="text-[12.5px] text-mute">Native GitHub, Email, Slack & Notion adapters + MCP servers can be configured in Integrations.</p>
      )}
      {options.length > 0 && (
        <div className="-my-1 divide-y divide-line">
          {options.map((o) => (
            <Toggle
              key={o.id}
              label={o.name}
              hint={o.kind.toUpperCase()}
              checked={bot.connections.includes(o.id)}
              disabled={saving === o.id}
              onChange={(v) => toggle(o.id, v)}
            />
          ))}
        </div>
      )}
      <button onClick={() => setView("integrations")} className="mt-2 text-[12.5px] font-medium text-accent hover:underline cursor-pointer">
        Open Integration Manager
      </button>
    </Card>
  );
}

function BotDetails({ bot }: { bot: Bot }) {
  const { state, toast } = useApp();
  const [editing, setEditing] = useState(false);

  const switchModel = async (id: string) => {
    if (id === bot.model) return;
    try {
      await api.updateBot(bot.id, { model: id });
      toast(`${bot.name} switched to ${state.models.find((m) => m.id === id)?.label ?? id}.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't switch model.");
    }
  };

  const tools = (Object.keys(TOOL_LABELS) as (keyof Bot["tools"])[]).filter((k) => bot.tools[k]);

  if (editing) {
    return (
      <div>
        <div className="mb-4 flex items-center justify-between">
          <span className="text-[14px] font-medium text-ink">Edit {bot.name}</span>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Done
          </Button>
        </div>
        <BotForm key={JSON.stringify(bot)} bot={bot} onDone={() => setEditing(false)} />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <Card title="Mandate & Permission">
        <p className="text-[13.5px] leading-relaxed text-ink">{bot.description || "No description."}</p>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <StatusChip tone={bot.approval === "full" ? "green" : bot.approval === "controlled" ? "indigo" : "amber"}>
            {bot.approval === "full" ? "Full Access" : bot.approval === "controlled" ? "Controlled Access" : "Ask First"}
          </StatusChip>
          {bot.isChiefOfStaff && <StatusChip tone="brand">Chief of Staff</StatusChip>}
        </div>
      </Card>

      <section>
        <h3 className="mb-1.5 text-[11.5px] font-medium tracking-wider text-faint uppercase">Model</h3>
        <ModelPicker value={bot.model} onChange={switchModel} />
      </section>

      <Card title="Skills">
        {bot.skills?.length ? (
          <div className="flex flex-wrap gap-1.5">
            {bot.skills.map((s) => (
              <TagChip key={s}>{s}</TagChip>
            ))}
          </div>
        ) : (
          <p className="text-[12.5px] text-mute">Dynamic skill matching active.</p>
        )}
      </Card>

      <Card title="Tools">
        <div className="flex flex-wrap gap-1.5">
          {tools.map((t) => (
            <span key={t} className="rounded-[4px] border border-line bg-raised px-2 py-0.5 text-[12px] text-ink">
              {TOOL_LABELS[t]}
            </span>
          ))}
        </div>
      </Card>

      <BotConnections bot={bot} />

      <Button className="w-full" onClick={() => setEditing(true)}>
        <Pencil size={14} /> Edit Agent Config
      </Button>
    </div>
  );
}

function BotInspector({ bot, tab, setTab }: { bot: Bot; tab: InspectorTab; setTab: (t: InspectorTab) => void }) {
  const current = tab === "members" || tab === "settings" ? "details" : tab;
  return (
    <>
      <div className="flex flex-col items-center px-5 pt-4 pb-4 text-center border-b border-line">
        <BotAvatar bot={bot} size={60} />
        <h2 className="font-display mt-2.5 text-[17px] font-bold text-ink">{bot.name}</h2>
        <p className="text-[12.5px] text-mute">
          {bot.title} · <span className="font-mono">@{bot.handle}</span>
        </p>
        <div className="mt-3">
          <Tabs
            value={current}
            onChange={setTab}
            tabs={[
              { value: "details", label: "Details" },
              { value: "memory", label: "Memory" },
              { value: "browser", label: "Browser" },
            ]}
          />
        </div>
      </div>
      <div className="p-4">
        {current === "details" && <BotDetails key={bot.id} bot={bot} />}
        {current === "memory" && <MemoryEditor bot={bot} />}
        {current === "browser" && <BrowserView bot={bot} />}
      </div>
    </>
  );
}

function RoomInspector({ room, tab, setTab }: { room: Room; tab: InspectorTab; setTab: (t: InspectorTab) => void }) {
  const { state, open } = useApp();
  const members = room.memberIds.map((id) => state.bots.find((b) => b.id === id)).filter((b): b is Bot => Boolean(b));
  const running = state.summaries[`room:${room.id}`]?.running ?? [];
  const current = tab === "settings" || tab === "memory" ? tab : "members";

  return (
    <>
      <div className="flex flex-col items-center px-5 pt-4 pb-4 text-center border-b border-line">
        <RoomAvatar colors={members.map((m) => m.color)} size={60} />
        <h2 className="font-display mt-2.5 text-[17px] font-bold text-ink">{room.name}</h2>
        <p className="mt-0.5 text-[12.5px] text-mute">{room.topic || `${members.length} agents`}</p>
        <div className="mt-3">
          <Tabs
            value={current}
            onChange={setTab}
            tabs={[
              { value: "members", label: "Members" },
              { value: "memory", label: "Room Memory" },
              { value: "settings", label: "Settings" },
            ]}
          />
        </div>
      </div>
      <div className="p-4">
        {current === "members" && (
          <ul className="divide-y divide-line rounded-[8px] border border-line bg-app">
            {members.map((bot) => (
              <li key={bot.id}>
                <button
                  onClick={() => open(`dm:${bot.id}`)}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-hover cursor-pointer"
                >
                  <BotAvatar bot={bot} size={32} busy={running.includes(bot.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-[13.5px] font-medium text-ink">
                      {bot.name}
                      {bot.id === room.leadId && <StatusChip tone="indigo">Lead</StatusChip>}
                    </span>
                    <span className="block truncate text-[12px] text-mute">{bot.title || bot.description}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {current === "memory" && <MemoryEditor scopeOverride={`room:${room.id}`} />}
        {current === "settings" && <RoomForm key={JSON.stringify(room)} room={room} />}
      </div>
    </>
  );
}

export function Inspector() {
  const { state, inspector, setInspector } = useApp();
  const [kind, id] = state.active ? state.active.split(":") : [null, null];
  const bot = kind === "dm" ? state.bots.find((b) => b.id === id) : undefined;
  const room = kind === "room" ? state.rooms.find((r) => r.id === id) : undefined;
  if (!bot && !room) return null;
  const setTab = (tab: InspectorTab) => setInspector({ open: true, tab });

  return (
    <aside aria-label="Details" className="flex h-full w-full flex-col bg-side">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
        <span className="text-[12px] font-medium tracking-wider text-faint uppercase">Inspector</span>
        <IconButton label="Close inspector" onClick={() => setInspector({ ...inspector, open: false })}>
          <X size={16} />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {bot && <BotInspector bot={bot} tab={inspector.tab} setTab={setTab} />}
        {room && <RoomInspector room={room} tab={inspector.tab} setTab={setTab} />}
      </div>
    </aside>
  );
}

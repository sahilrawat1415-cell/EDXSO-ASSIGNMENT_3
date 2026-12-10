"use client";

import clsx from "clsx";
import { Check, RefreshCw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client/api";
import { formatContext } from "@/lib/client/format";
import type { ModelOption } from "@/lib/shared/types";
import { useApp } from "./OpenCrewBotApp";
import { Drawer, StatusChip } from "./ui";

const price = (n: number | null) => (n === null ? "–" : n === 0 ? "Free" : `$${Number(n.toFixed(2))}`);

function ModelDialog({ value, onPick, onClose }: { value: string; onPick: (id: string) => void; onClose: () => void }) {
  const { state, dispatch, toast } = useApp();
  const [query, setQuery] = useState("");
  const [liveOnly, setLiveOnly] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const models = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.models
      .filter((m) => (!liveOnly || m.live) && (!q || `${m.id} ${m.label} ${m.provider}`.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.live) - Number(a.live) || a.provider.localeCompare(b.provider) || a.label.localeCompare(b.label));
  }, [state.models, query, liveOnly]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      const { models: fresh } = await api.models(true);
      dispatch({ type: "models", models: fresh });
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't refresh models.");
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Drawer title="Choose Model" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-[6px] border border-line bg-raised px-3 focus-within:border-accent">
            <Search size={15} className="shrink-0 text-faint" />
            <input
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive((i) => Math.min(i + 1, models.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((i) => Math.max(i - 1, 0));
                } else if (e.key === "Enter" && models[active]) {
                  onPick(models[active].id);
                }
              }}
              placeholder="Search Groq, OpenAI, Anthropic, Gemini, Ollama, Nebius..."
              className="min-w-0 flex-1 bg-transparent text-[14px] text-ink placeholder:text-faint focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={refresh}
            disabled={refreshing}
            title="Refresh live catalog & local Ollama"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] border border-line bg-raised text-mute hover:text-ink disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw size={15} className={clsx(refreshing && "animate-spin")} />
          </button>
        </div>

        <label className="flex items-center justify-between text-[13px] text-mute cursor-pointer">
          <span>Show configured / live models only</span>
          <input type="checkbox" checked={liveOnly} onChange={(e) => setLiveOnly(e.target.checked)} className="accent-accent" />
        </label>

        <ul ref={listRef} className="divide-y divide-line rounded-[8px] border border-line bg-raised">
          {models.map((m: ModelOption, i: number) => {
            const selected = m.id === value;
            return (
              <li key={m.id} data-index={i}>
                <button
                  type="button"
                  onClick={() => onPick(m.id)}
                  className={clsx(
                    "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors cursor-pointer",
                    selected ? "bg-active" : i === active ? "bg-hover" : "hover:bg-hover",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[14px] font-medium text-ink">{m.label}</span>
                      <StatusChip tone={m.live ? (m.local ? "brand" : "green") : "neutral"}>
                        {m.local ? "Local" : m.live ? "Live" : m.provider}
                      </StatusChip>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[12px] text-mute">
                      {m.id} · {formatContext(m.context)} · {price(m.inputPerM)} / {price(m.outputPerM)} per 1M
                    </p>
                  </div>
                  {selected && <Check size={16} className="shrink-0 text-accent" />}
                </button>
              </li>
            );
          })}
          {models.length === 0 && <li className="px-4 py-6 text-center text-[13px] text-mute">No models match.</li>}
        </ul>
      </div>
    </Drawer>
  );
}

export function ModelPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { state } = useApp();
  const [open, setOpen] = useState(false);
  const current = state.models.find((m) => m.id === value);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center justify-between gap-2 rounded-[6px] border border-line bg-raised px-3.5 py-2.5 text-left transition-colors hover:border-line-strong cursor-pointer"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-medium text-ink">{current?.label ?? value}</span>
            {current && <StatusChip tone={current.live ? "green" : "neutral"}>{current.local ? "Local" : current.live ? "Live" : current.provider}</StatusChip>}
          </div>
          <p className="truncate font-mono text-[12px] text-mute">{value}</p>
        </div>
        <span className="shrink-0 text-[13px] font-medium text-accent">Change</span>
      </button>
      {open && (
        <ModelDialog
          value={value}
          onPick={(id) => {
            setOpen(false);
            onChange(id);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

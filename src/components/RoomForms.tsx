"use client";

import clsx from "clsx";
import { Check } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/client/api";
import type { Room, RoomInput } from "@/lib/shared/types";
import { useApp } from "./OpenCrewBotApp";
import { BotAvatar, Button, Drawer, Field, Segmented, inputClass } from "./ui";

export function RoomForm({ room, onDone }: { room?: Room; onDone?: (room: Room) => void }) {
  const { state, open, toast } = useApp();
  const [initial, setInitial] = useState<RoomInput>(() =>
    room
      ? { ...room }
      : { name: "", topic: "", emoji: "", memberIds: [], leadId: null, responder: "chief_of_staff", projectId: "meetuniversity", pinned: false },
  );
  const [form, setForm] = useState<RoomInput>(initial);
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const set = <K extends keyof RoomInput>(k: K, v: RoomInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  const toggleMember = (id: string) =>
    setForm((f) => {
      const memberIds = f.memberIds.includes(id) ? f.memberIds.filter((m) => m !== id) : [...f.memberIds, id];
      const leadId = f.leadId && memberIds.includes(f.leadId) ? f.leadId : (memberIds[0] ?? null);
      return { ...f, memberIds, leadId };
    });

  const save = async () => {
    setSaving(true);
    try {
      if (room) {
        const { room: saved } = await api.updateRoom(room.id, form);
        setInitial({ ...saved });
        setForm({ ...saved });
        onDone?.(saved);
      } else {
        const { room: created } = await api.createRoom(form);
        open(`room:${created.id}`);
        onDone?.(created);
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't save.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!room || !window.confirm(`Delete ${room.name}? The room's chat is deleted too.`)) return;
    try {
      await api.deleteRoom(room.id);
      open(null);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't delete.");
    }
  };

  const members = state.bots.filter((b) => form.memberIds.includes(b.id));

  return (
    <div className="flex flex-col space-y-5">
      <Field label="Room Name">
        <input className={inputClass} value={form.name} maxLength={40} onChange={(e) => set("name", e.target.value)} placeholder="Growth Squad" />
      </Field>
      <Field label="Topic & Goal">
        <input className={inputClass} value={form.topic} maxLength={120} onChange={(e) => set("topic", e.target.value)} placeholder="Cross-functional campaign execution" />
      </Field>
      <Field label="Shared Project Memory ID" hint="Rooms sharing a projectId read & write the same Project MEMORY.md.">
        <input className={clsx(inputClass, "font-mono")} value={form.projectId ?? ""} onChange={(e) => set("projectId", e.target.value)} placeholder="meetuniversity" />
      </Field>

      <div>
        <span className="mb-1.5 block text-[13px] font-medium text-mute">Members</span>
        <ul className="divide-y divide-line rounded-[8px] border border-line bg-raised">
          {state.bots.map((bot) => {
            const on = form.memberIds.includes(bot.id);
            return (
              <li key={bot.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => toggleMember(bot.id)}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-hover cursor-pointer"
                >
                  <BotAvatar bot={bot} size={30} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-medium text-ink">{bot.name}</span>
                    <span className="block truncate text-[12px] text-mute">{bot.title || bot.description}</span>
                  </span>
                  <span
                    className={clsx(
                      "flex h-5 w-5 items-center justify-center rounded-full border",
                      on ? "border-accent bg-accent text-accent-ink" : "border-line-strong bg-raised",
                    )}
                  >
                    {on && <Check size={12} strokeWidth={3} />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <Field label="Orchestration & Routing Mode">
        <Segmented
          value={form.responder}
          onChange={(v) => set("responder", v)}
          options={[
            { value: "chief_of_staff", label: "Chief of Staff", hint: "DAG plan + parallel run." },
            { value: "auto", label: "Smart Auto", hint: "Chief for complex, Jev/lead for chat." },
            { value: "lead", label: "Lead", hint: "Lead handles requests." },
            { value: "everyone", label: "Everyone", hint: "All members reply." },
          ]}
        />
      </Field>

      {members.length > 0 && (
        <Field label="Room Lead / Chief">
          <select className={clsx(inputClass, "appearance-none")} value={form.leadId ?? ""} onChange={(e) => set("leadId", e.target.value || null)}>
            {members.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.title})
              </option>
            ))}
          </select>
        </Field>
      )}

      {room && (
        <div className="pt-2">
          <Button variant="danger" size="sm" onClick={remove}>
            Delete room
          </Button>
        </div>
      )}

      {(dirty || !room) && (
        <div className="sticky bottom-0 -mx-5 flex items-center justify-end gap-2 border-t border-line bg-side px-5 py-3">
          {room && (
            <Button variant="ghost" onClick={() => setForm(initial)}>
              Discard
            </Button>
          )}
          <Button variant="primary" onClick={save} disabled={saving || !form.name.trim() || (room && !dirty)}>
            {saving ? "Saving…" : room ? "Save changes" : "Create room"}
          </Button>
        </div>
      )}
    </div>
  );
}

export function NewRoomDrawer({ onClose }: { onClose: () => void }) {
  return (
    <Drawer title="Create Collaboration Room" onClose={onClose}>
      <RoomForm onDone={onClose} />
    </Drawer>
  );
}

"use client";

import clsx from "clsx";
import { Check, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client/api";
import type { Bot, BotInput, MemoryScope } from "@/lib/shared/types";
import { useApp } from "./OpenCrewBotApp";
import { ModelPicker } from "./ModelPicker";
import { Button, Drawer, Field, Mascot, Segmented, StatusChip, Tabs, TagChip, Toggle, inputClass } from "./ui";

export const BOT_COLORS = ["#6366F1", "#10B981", "#F59E0B", "#EC4899", "#0EA5E9", "#8B5CF6", "#14B8A6", "#EF4444"];

function blankBot(defaultModel: string): BotInput {
  return {
    name: "",
    title: "",
    description: "",
    instructions: "",
    emoji: "",
    color: BOT_COLORS[0],
    model: defaultModel,
    fallbackModels: [],
    tools: { webSearch: true, memory: true, codeMode: false, browser: false, askUser: true, dataAnalysis: false, files: true },
    skills: [],
    approval: "ask",
    expectedOutputFormat: "Clear summary with citations and actionable next steps.",
    pinned: false,
  };
}

export function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Color">
      {BOT_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={`Color ${c}`}
          onClick={() => onChange(c)}
          className={clsx(
            "flex h-7 w-7 items-center justify-center rounded-full transition-transform hover:scale-110 cursor-pointer",
            value === c && "ring-2 ring-accent ring-offset-2 ring-offset-side",
          )}
          style={{ background: c }}
        >
          {value === c && <Check size={14} className="text-white" />}
        </button>
      ))}
    </div>
  );
}

export function BotForm({ bot, onDone }: { bot?: Bot; onDone?: (bot: Bot) => void }) {
  const { state, open, toast } = useApp();
  const defaultModel = state.models.find((m) => m.live)?.id ?? state.models[0]?.id ?? "MiniMaxAI/MiniMax-M3";
  const [initial, setInitial] = useState<BotInput>(() => (bot ? { ...bot } : blankBot(defaultModel)));
  const [form, setForm] = useState<BotInput>(initial);
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  const set = <K extends keyof BotInput>(k: K, v: BotInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setTool = (k: keyof BotInput["tools"], v: boolean) => setForm((f) => ({ ...f, tools: { ...f.tools, [k]: v } }));
  const toggleSkill = (skillId: string) =>
    setForm((f) => {
      const cur = f.skills ?? [];
      return { ...f, skills: cur.includes(skillId) ? cur.filter((s) => s !== skillId) : [...cur, skillId] };
    });

  const save = async () => {
    setSaving(true);
    try {
      if (bot) {
        const { bot: saved } = await api.updateBot(bot.id, form);
        setInitial({ ...saved });
        setForm({ ...saved });
        toast("Agent updated. Changes apply immediately.");
        onDone?.(saved);
      } else {
        const { bot: created } = await api.createBot(form);
        open(`dm:${created.id}`);
        onDone?.(created);
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't save agent.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!bot || !window.confirm(`Delete ${bot.name}? Its chat and MEMORY.md are deleted too.`)) return;
    try {
      await api.deleteBot(bot.id);
      open(null);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't delete.");
    }
  };

  return (
    <div className="flex flex-col space-y-5">
      <div className="flex items-center gap-4">
        <Mascot color={form.color} size={56} />
        <ColorPicker value={form.color} onChange={(c) => set("color", c)} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Name">
          <input className={inputClass} value={form.name} maxLength={40} onChange={(e) => set("name", e.target.value)} placeholder="Nova" />
        </Field>
        <Field label="Role">
          <input className={inputClass} value={form.title} maxLength={40} onChange={(e) => set("title", e.target.value)} placeholder="Market Analyst" />
        </Field>
      </div>

      {bot && (
        <Field label="Handle" hint="Used for @mentions in rooms.">
          <div className="relative">
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[14px] text-faint">@</span>
            <input
              className={clsx(inputClass, "pl-7 font-mono")}
              value={form.handle ?? bot.handle}
              onChange={(e) => set("handle", e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ""))}
            />
          </div>
        </Field>
      )}

      <Field label="Purpose" hint="One sentence used by Chief of Staff for task delegation.">
        <input
          className={inputClass}
          value={form.description}
          maxLength={200}
          onChange={(e) => set("description", e.target.value)}
          placeholder="Analyzes funnel performance and competitive pricing."
        />
      </Field>

      <Field label="System Instructions">
        <textarea
          className={clsx(inputClass, "min-h-24 resize-y leading-relaxed")}
          value={form.instructions}
          onChange={(e) => set("instructions", e.target.value)}
          placeholder="Be evidence-driven, cite sources, and store user preferences in memory."
        />
      </Field>

      <Field label="Expected Output Format">
        <input
          className={inputClass}
          value={form.expectedOutputFormat ?? ""}
          onChange={(e) => set("expectedOutputFormat", e.target.value)}
          placeholder="Executive summary, comparison table, and next steps."
        />
      </Field>

      <div>
        <span className="mb-1.5 block text-[13px] font-medium text-mute">Primary Model</span>
        <ModelPicker value={form.model} onChange={(id) => set("model", id)} />
      </div>

      <div>
        <span className="mb-1.5 block text-[13px] font-medium text-mute">Assigned Skills</span>
        <div className="flex flex-wrap gap-1.5">
          {state.skills.map((skill) => (
            <TagChip key={skill.id} active={(form.skills ?? []).includes(skill.id)} onClick={() => toggleSkill(skill.id)}>
              {skill.name}
            </TagChip>
          ))}
        </div>
      </div>

      <div>
        <span className="mb-1.5 block text-[13px] font-medium text-mute">Tools</span>
        <div className="divide-y divide-line rounded-[8px] border border-line bg-raised px-4">
          <Toggle label="Web search & page reader" checked={form.tools.webSearch} onChange={(v) => setTool("webSearch", v)} />
          <Toggle label="Persistent MEMORY.md" checked={form.tools.memory} onChange={(v) => setTool("memory", v)} />
          <Toggle label="Spreadsheet & Data Analysis" checked={form.tools.dataAnalysis} onChange={(v) => setTool("dataAnalysis", v)} />
          <Toggle label="Artifact files (read/write)" checked={form.tools.files} onChange={(v) => setTool("files", v)} />
          <Toggle label="QuickJS Code Mode" checked={form.tools.codeMode} onChange={(v) => setTool("codeMode", v)} />
          <Toggle label="Ask user questions" checked={form.tools.askUser} onChange={(v) => setTool("askUser", v)} />
          <Toggle label="Cloud Browser (Browserbase)" checked={form.tools.browser} onChange={(v) => setTool("browser", v)} />
        </div>
      </div>

      <Field label="Permission Level">
        <Segmented
          value={form.approval}
          onChange={(v) => set("approval", v)}
          options={[
            { value: "ask", label: "Ask First", hint: "Every external/write action asks." },
            { value: "controlled", label: "Controlled", hint: "Safe reads & quota limits only." },
            { value: "full", label: "Full Access", hint: "Permitted tools run autonomously." },
          ]}
        />
      </Field>

      {bot && (
        <div className="pt-2">
          <Button variant="danger" size="sm" onClick={remove}>
            Delete agent
          </Button>
        </div>
      )}

      {(dirty || !bot) && (
        <div className="sticky bottom-0 -mx-5 flex items-center justify-end gap-2 border-t border-line bg-side px-5 py-3">
          {bot && (
            <Button variant="ghost" onClick={() => setForm(initial)}>
              Discard
            </Button>
          )}
          <Button variant="primary" onClick={save} disabled={saving || !form.name.trim() || (bot && !dirty)}>
            {saving ? "Saving…" : bot ? "Save changes" : "Create agent"}
          </Button>
        </div>
      )}
    </div>
  );
}

export function NaturalLanguageAgentFactory({ onCreated }: { onCreated?: (bot: Bot) => void }) {
  const { refresh, open, toast } = useApp();
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);

  const presets = [
    "Create a Partnership Lead named Priya who researches Indian K-12 CBSE schools for MeetUniversity School Partnerships, drafts outreach emails, stores school leads in memory, and uses Ask First permissions.",
    "Create a Financial Strategist named Fin who models SaaS & EdTech unit economics, analyzes sales spreadsheets with Data Analysis, uses Controlled Access, and outputs sensitivity tables.",
  ];

  const create = async () => {
    if (!prompt.trim()) return;
    setBusy(true);
    try {
      const res = await api.generateBot(prompt, true);
      await refresh();
      if (res.bot) {
        toast(`Created "${res.bot.name}" (@${res.bot.handle}) — live immediately!`);
        open(`dm:${res.bot.id}`);
        onCreated?.(res.bot);
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : "Failed to generate agent.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-[8px] border border-line bg-app p-3.5 text-[13px] text-mute">
        Describe any specialized role in natural language. The Agent Factory provisions its persona, model, skills, tools, memory, permissions, and expected output format immediately—no code edits required.
      </div>
      <Field label="Describe the agent you need">
        <textarea
          className={clsx(inputClass, "min-h-32 resize-y leading-relaxed")}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="e.g., Create a Class 11 Student Counselor named Aarav with Market Research and Email Drafting skills using Controlled Access..."
        />
      </Field>
      <div className="space-y-1.5">
        <span className="block text-[12px] font-medium text-faint">Quick templates</span>
        {presets.map((p, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => setPrompt(p)}
            className="block w-full rounded-[6px] border border-line bg-raised px-3 py-2 text-left text-[12.5px] text-mute hover:border-line-strong hover:text-ink cursor-pointer"
          >
            {p}
          </button>
        ))}
      </div>
      <div className="flex justify-end">
        <Button variant="primary" disabled={busy || !prompt.trim()} onClick={create}>
          <Sparkles size={15} />
          {busy ? "Generating & registering…" : "Generate & Activate Agent"}
        </Button>
      </div>
    </div>
  );
}

export function NewBotDrawer({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<"nl" | "manual">("nl");
  return (
    <Drawer title="Create Workforce Agent" onClose={onClose}>
      <div className="mb-5">
        <Tabs
          value={mode}
          onChange={setMode}
          tabs={[
            { value: "nl", label: "Natural Language Factory" },
            { value: "manual", label: "Manual Configuration" },
          ]}
        />
      </div>
      {mode === "nl" ? <NaturalLanguageAgentFactory onCreated={onClose} /> : <BotForm onDone={onClose} />}
    </Drawer>
  );
}

export function MemoryEditor({ bot, scopeOverride }: { bot?: Bot; scopeOverride?: MemoryScope }) {
  const { state, toast } = useApp();
  const scope: MemoryScope = scopeOverride ?? `agent:${bot!.id}`;
  const [content, setContent] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [meta, setMeta] = useState<{ path: string; limit: { lines: number; bytes: number } } | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = content !== null && content !== saved;
  const version = (bot ? state.memoryVersion[bot.id] : 0) ?? state.memoryVersion[scope] ?? 0;

  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  useEffect(() => {
    if (dirtyRef.current) return;
    let cancelled = false;
    api
      .getScopedMemory(scope)
      .then((data) => {
        if (cancelled) return;
        setSaved(data.content);
        setContent(data.content);
        setMeta({ path: data.path, limit: data.limit });
      })
      .catch((error) => toast(error instanceof Error ? error.message : "Couldn't load memory."));
    return () => {
      cancelled = true;
    };
  }, [scope, version, toast]);

  const save = async () => {
    if (content === null) return;
    setSaving(true);
    try {
      const data = await api.saveScopedMemory(scope, content, "Edited in inspector");
      setSaved(data.content);
      setContent(data.content);
      toast("Memory saved and persisted to disk.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't save memory.");
    } finally {
      setSaving(false);
    }
  };

  const lines = content ? content.trimEnd().split("\n").length : 0;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <StatusChip tone="neutral">{scope}</StatusChip>
        <span className="font-mono text-[11.5px] text-faint">
          {lines} {lines === 1 ? "line" : "lines"}
        </span>
      </div>
      <textarea
        value={content ?? ""}
        onChange={(e) => setContent(e.target.value)}
        disabled={content === null}
        spellCheck={false}
        aria-label="MEMORY.md"
        className={clsx(inputClass, "h-[46vh] min-h-[220px] resize-y p-3.5 font-mono text-[12.5px] leading-relaxed")}
      />
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate font-mono text-[11px] text-faint" title={meta?.path}>
          {meta?.path ?? "MEMORY.md"}
        </span>
        <span className="flex shrink-0 gap-2">
          {dirty && (
            <Button size="sm" variant="ghost" onClick={() => setContent(saved)}>
              Revert
            </Button>
          )}
          <Button size="sm" variant="primary" disabled={!dirty || saving} onClick={save}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </span>
      </div>
    </div>
  );
}

"use client";

import clsx from "clsx";
import { ArrowDown, ArrowUp, FileSpreadsheet, Pause, Play, Plus, RefreshCw, Save, Trash2, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { timeLabel } from "@/lib/client/format";
import { useConnections } from "@/lib/client/use-connections";
import type { MemoryProvenanceEntry, MemoryScope, SkillDefinition, TaskRoutingConfig } from "@/lib/shared/types";
import { useApp } from "./OpenCrewBotApp";
import { Button, Field, MarkdownView, StatusChip, Toggle, inputClass } from "./ui";

// ── 5. Memory Manager (Agent + Room + Project + Provenance) ─────────────

export function MemoryManagerView() {
  const { state, toast } = useApp();
  const [scopes, setScopes] = useState<Array<{ scope: MemoryScope; label: string; kind: "agent" | "room" | "project" }>>([]);
  const [activeScope, setActiveScope] = useState<MemoryScope | null>(null);
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [path, setPath] = useState("");
  const [why, setWhy] = useState("Manual preference / knowledge correction");
  const [provenance, setProvenance] = useState<MemoryProvenanceEntry[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void api.memoryOverview().then((d) => {
      setScopes(d.scopes);
      setProvenance(d.provenance);
      if (!activeScope && d.scopes[0]) setActiveScope(d.scopes[0].scope);
    });
  }, [activeScope]);

  useEffect(() => {
    if (!activeScope) return;
    void api.getScopedMemory(activeScope).then((d) => {
      setContent(d.content);
      setSavedContent(d.content);
      setPath(d.path);
      setProvenance(d.provenance);
    });
  }, [activeScope, state.memoryVersion]);

  const save = async () => {
    if (!activeScope) return;
    setSaving(true);
    try {
      const res = await api.saveScopedMemory(activeScope, content, why);
      setSavedContent(res.content);
      setContent(res.content);
      setProvenance(res.provenance);
      toast("Memory file saved to disk and provenance recorded.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Failed to save memory.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 px-6 py-8">
      <div>
        <h1 className="font-display text-[26px] font-bold text-ink">Memory Manager & Provenance</h1>
        <p className="text-[14px] text-mute">
          Persistent Markdown memory across individual agents, shared rooms, and shared projects—fully readable, editable, and tracked with provenance.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[290px_1fr]">
        <div className="genesis-card divide-y divide-line overflow-hidden self-start">
          <div className="px-4 py-3 text-[12px] font-medium text-faint uppercase">Memory Scopes</div>
          {scopes.map((s) => (
            <button
              key={s.scope}
              onClick={() => setActiveScope(s.scope)}
              className={clsx("flex w-full items-center justify-between px-4 py-2.5 text-left text-[13.5px] cursor-pointer", activeScope === s.scope ? "bg-active font-medium text-accent" : "hover:bg-hover text-ink")}
            >
              <span className="truncate">{s.label}</span>
              <StatusChip tone={s.kind === "project" ? "brand" : s.kind === "room" ? "indigo" : "neutral"}>{s.kind}</StatusChip>
            </button>
          ))}
        </div>

        <div className="space-y-5">
          <div className="genesis-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-mono text-[12px] text-mute">{path}</span>
              </div>
              <Button size="sm" variant="primary" disabled={saving || content === savedContent} onClick={save}>
                <Save size={14} /> {saving ? "Saving…" : "Save MEMORY.md"}
              </Button>
            </div>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              spellCheck={false}
              className={clsx(inputClass, "h-72 resize-y font-mono text-[12.5px] leading-relaxed")}
            />
            <Field label="Provenance note (why this edit was made)">
              <input className={inputClass} value={why} onChange={(e) => setWhy(e.target.value)} />
            </Field>
          </div>

          <div className="genesis-card p-5 space-y-3">
            <h2 className="font-display text-[16px] font-bold text-ink">Memory Provenance Trail (What · When · Who · Why)</h2>
            <div className="divide-y divide-line">
              {provenance.map((p) => (
                <div key={p.id} className="py-2.5 text-[13px] flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <span className="font-medium text-ink">{p.what}</span>
                    <p className="text-[12px] text-mute">
                      By <strong>{p.by}</strong> · Why: {p.why} · Section: {p.section}
                    </p>
                  </div>
                  <span className="font-mono text-[11.5px] text-faint">{timeLabel(p.when)}</span>
                </div>
              ))}
              {provenance.length === 0 && <p className="py-4 text-[13px] text-mute">No provenance events recorded for this scope yet.</p>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── 6. Skills, Tools & Data Analysis Manager ────────────────────────────

export function SkillsManagerView() {
  const { state, dispatch, toast } = useApp();
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Operations");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [files, setFiles] = useState<Array<{ name: string; size: number }>>([]);
  const [analysis, setAnalysis] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    void api.listFiles().then((d) => setFiles(d.files));
  }, []);

  const createSkill = async () => {
    if (!name.trim()) return;
    try {
      await api.saveSkill({
        id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        name: name.trim(),
        category,
        description: description.trim() || "Custom domain skill",
        triggers: [name.toLowerCase().split(" ")[0]],
        recommendedTools: ["web_search", "memory_add"],
        instructions: instructions.trim() || "Execute clearly and cite sources.",
        outputFormat: "Structured Markdown summary.",
        builtIn: false,
      });
      const res = await api.skills();
      dispatch({ type: "skills", skills: res.skills });
      setName("");
      setDescription("");
      setInstructions("");
      toast("Reusable skill saved.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Failed to save skill.");
    }
  };

  const runAnalysis = async (filename: string) => {
    try {
      const res = await api.analyzeFile(filename);
      setAnalysis(res.analysis as Record<string, unknown>);
      setFiles(res.files);
      toast(`Analyzed ${filename} and generated SVG charts.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Analysis failed.");
    }
  };

  const upload = async (file: File) => {
    try {
      const res = await api.uploadFile(file);
      setFiles(res.files);
      toast(`Uploaded ${res.uploaded} to workspace artifacts.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Upload failed.");
    }
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-8 px-6 py-8">
      <div>
        <h1 className="font-display text-[26px] font-bold text-ink">Skills, Tools & Data Workspace</h1>
        <p className="text-[14px] text-mute">
          {state.skills.length} reusable skills dynamically loaded by agents, plus deterministic CSV/XLSX spreadsheet analytics & charts for Demo 3.
        </p>
      </div>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {state.skills.map((s: SkillDefinition) => (
          <div key={s.id} className="genesis-card p-4 flex flex-col justify-between space-y-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-[15px] font-bold text-ink">{s.name}</span>
                <StatusChip tone={s.builtIn ? "indigo" : "neutral"}>{s.category}</StatusChip>
              </div>
              <p className="mt-1.5 text-[13px] leading-snug text-mute">{s.description}</p>
            </div>
            <div className="flex flex-wrap gap-1">
              {s.recommendedTools.map((t) => (
                <span key={t} className="rounded-[4px] bg-raised-2 px-1.5 py-0.5 font-mono text-[11px] text-mute">
                  {t}
                </span>
              ))}
            </div>
          </div>
        ))}
      </section>

      {/* Real Spreadsheet Analyzer + Artifact Manager (Demo 3) */}
      <section className="genesis-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-[18px] font-bold text-ink">Data Analysis & Spreadsheet Engine</h2>
            <p className="text-[13px] text-mute">Upload any CSV/XLSX or run live deterministic funnel & revenue analysis on MeetUniversity sample data.</p>
          </div>
          <label className="inline-flex h-[36px] items-center gap-2 rounded-[6px] border border-line bg-raised px-3 text-[13px] font-medium text-ink hover:bg-hover cursor-pointer">
            <Upload size={14} /> Upload CSV / XLSX
            <input type="file" accept=".csv,.xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          {files.map((f) => (
            <div key={f.name} className="flex items-center gap-2 rounded-[6px] border border-line bg-app px-3 py-1.5 text-[13px]">
              <FileSpreadsheet size={14} className="text-accent" />
              <a href={`/api/files/${encodeURIComponent(f.name)}`} target="_blank" rel="noopener noreferrer" className="font-mono text-[12px] text-ink hover:underline">
                {f.name}
              </a>
              {(f.name.endsWith(".csv") || f.name.endsWith(".xlsx")) && (
                <Button size="sm" variant="secondary" onClick={() => runAnalysis(f.name)}>
                  Analyze
                </Button>
              )}
            </div>
          ))}
        </div>

        {analysis && (
          <div className="space-y-4 border-t border-line pt-4">
            <div className="grid gap-4 md:grid-cols-2">
              {(analysis.chartFiles as string[] | undefined)?.map((chart) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={chart} src={`/api/files/${encodeURIComponent(chart)}`} alt={chart} className="w-full rounded-[8px] border border-line" />
              ))}
            </div>
            <pre className="max-h-64 overflow-auto rounded-[8px] border border-line bg-app p-3 font-mono text-[12px] text-mute">
              {JSON.stringify(analysis, null, 2)}
            </pre>
          </div>
        )}
      </section>

      {/* Add Custom Skill */}
      <section className="genesis-card p-6 space-y-4">
        <h2 className="font-display text-[17px] font-bold text-ink">Register Custom Skill</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Skill Name">
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Partner Onboarding" />
          </Field>
          <Field label="Category">
            <input className={inputClass} value={category} onChange={(e) => setCategory(e.target.value)} />
          </Field>
        </div>
        <Field label="Description">
          <input className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this skill accomplishes" />
        </Field>
        <Field label="Execution Protocol">
          <textarea className={clsx(inputClass, "min-h-20")} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Step-by-step protocol..." />
        </Field>
        <div className="flex justify-end">
          <Button variant="primary" disabled={!name.trim()} onClick={createSkill}>
            <Plus size={14} /> Add Skill
          </Button>
        </div>
      </section>
    </div>
  );
}

// ── 9. Integration Manager (Live vs Mock + MCP) ─────────────────────────

export function IntegrationManagerView() {
  const { state, toast } = useApp();
  const { data, reload, loading } = useConnections(state.connectionsVersion);
  const [mcpName, setMcpName] = useState("");
  const [transport, setTransport] = useState<"http" | "stdio">("http");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpCmd, setMcpCmd] = useState("");
  const [mcpToken, setMcpToken] = useState("");

  const addMcp = async () => {
    try {
      const res = await api.addMcpServer({
        name: mcpName,
        transport,
        url: transport === "http" ? mcpUrl : undefined,
        command: transport === "stdio" ? mcpCmd : undefined,
        token: mcpToken || undefined,
      });
      setMcpName("");
      setMcpUrl("");
      setMcpCmd("");
      setMcpToken("");
      reload();
      toast(
        res.approvalRequired
          ? "Stdio MCP server registered as pending. Approve it in the Approval Centre before spawning local commands."
          : "MCP server added.",
      );
    } catch (error) {
      toast(error instanceof Error ? error.message : "Failed to add MCP server.");
    }
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-8 px-6 py-8">
      <div>
        <h1 className="font-display text-[26px] font-bold text-ink">Integration Manager</h1>
        <p className="text-[14px] text-mute">
          Working native adapters, Composio OAuth apps, and HTTP/stdio MCP servers—with explicit LIVE vs MOCK/DISCONNECTED labeling.
        </p>
      </div>

      {loading && <p className="text-mute">Loading integrations…</p>}

      {data && (
        <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {data.nativeIntegrations.map((item) => (
            <div key={item.id} className="genesis-card p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-[16px] font-bold text-ink">{item.name}</span>
                <StatusChip tone={item.status === "live" ? "brand" : item.status === "mock" ? "amber" : "neutral"}>
                  {item.status.toUpperCase()}
                </StatusChip>
              </div>
              <p className="text-[13px] text-mute">{item.description}</p>
              <p className="text-[12px] text-faint">{item.details}</p>
              <div className="flex flex-wrap gap-1 pt-1">
                {item.capabilities.map((c) => (
                  <span key={c} className="rounded-[4px] bg-raised-2 px-1.5 py-0.5 font-mono text-[11px] text-ink">
                    {c}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* MCP Servers */}
      <section className="genesis-card p-6 space-y-4">
        <h2 className="font-display text-[18px] font-bold text-ink">MCP Servers (HTTP & Local Stdio)</h2>
        {data?.mcpServers.length ? (
          <div className="divide-y divide-line rounded-[8px] border border-line">
            {data.mcpServers.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-ink">{s.name}</span>
                    <StatusChip tone="indigo">{s.transport}</StatusChip>
                    {s.transport === "stdio" && !s.approved && <StatusChip tone="amber">Pending Approval</StatusChip>}
                  </div>
                  <p className="font-mono text-[12px] text-mute">{s.transport === "stdio" ? s.command : s.url}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        const r = await api.testMcpServer(s.id);
                        toast(`${s.name}: ${r.tools} tools active.`);
                      } catch (err) {
                        toast(err instanceof Error ? err.message : "Test failed.");
                      }
                    }}
                  >
                    Test
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={async () => {
                      await api.removeMcpServer(s.id);
                      reload();
                    }}
                  >
                    <Trash2 size={13} />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[13px] text-mute">No custom MCP servers registered yet.</p>
        )}

        <div className="grid gap-3 pt-2 sm:grid-cols-4">
          <input className={inputClass} value={mcpName} onChange={(e) => setMcpName(e.target.value)} placeholder="Server name (e.g. GitHub MCP)" />
          <select className={inputClass} value={transport} onChange={(e) => setTransport(e.target.value as "http" | "stdio")}>
            <option value="http">HTTP / SSE URL</option>
            <option value="stdio">Local stdio command</option>
          </select>
          {transport === "http" ? (
            <input className={inputClass} value={mcpUrl} onChange={(e) => setMcpUrl(e.target.value)} placeholder="https://api.githubcopilot.com/mcp/" />
          ) : (
            <input className={inputClass} value={mcpCmd} onChange={(e) => setMcpCmd(e.target.value)} placeholder="npx -y @modelcontextprotocol/server-github" />
          )}
          <input className={inputClass} type="password" value={mcpToken} onChange={(e) => setMcpToken(e.target.value)} placeholder="Bearer token (optional)" />
        </div>
        <div className="flex justify-end">
          <Button variant="primary" disabled={!mcpName.trim()} onClick={addMcp}>
            Add MCP Server
          </Button>
        </div>
      </section>
    </div>
  );
}

// ── 10. Model Configuration & Routing View ──────────────────────────────

export function ModelConfigView() {
  const { state, dispatch, toast } = useApp();
  const [routing, setRouting] = useState<TaskRoutingConfig>(
    state.routing ?? { enabled: true, fastModel: "", balancedModel: "", reasoningModel: "", codeModel: "", fallbackOrder: [] },
  );
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [applyToCrew, setApplyToCrew] = useState(true);
  const [fallbackDraft, setFallbackDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const addFallbackModel = (modelId: string) => {
    if (!modelId) return;
    setRouting((r) => (r.fallbackOrder.includes(modelId) ? r : { ...r, fallbackOrder: [...r.fallbackOrder, modelId] }));
    setFallbackDraft("");
  };

  const moveFallback = (index: number, delta: -1 | 1) => {
    setRouting((r) => {
      const next = [...r.fallbackOrder];
      const target = index + delta;
      if (target < 0 || target >= next.length) return r;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...r, fallbackOrder: next };
    });
  };

  const saveAll = async (forceApplyCrew = false) => {
    setSaving(true);
    try {
      const payloadSecrets: Record<string, string> = {};
      for (const [k, v] of Object.entries(secrets)) {
        if (v.trim() !== "") payloadSecrets[k] = v.trim();
      }
      const addedLlmKey = Boolean(
        payloadSecrets.groqApiKey ||
          payloadSecrets.openaiApiKey ||
          payloadSecrets.anthropicApiKey ||
          payloadSecrets.googleApiKey ||
          payloadSecrets.openrouterApiKey ||
          payloadSecrets.nebiusApiKey,
      );
      const res = await api.saveSettings({
        secrets: payloadSecrets,
        routing,
        applyBestModelToAll: forceApplyCrew || (applyToCrew && addedLlmKey),
      });
      dispatch({ type: "settings", status: res.status, routing: res.routing, models: res.models, bots: res.bots });
      setSecrets({});
      toast(forceApplyCrew || (applyToCrew && addedLlmKey) ? "Credentials saved & agents switched to active best model." : "Models, routing rules, and encrypted server credentials updated.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Failed to save settings.");
    } finally {
      setSaving(false);
    }
  };

  const secretFields = [
    { key: "groqApiKey", label: "Groq API Key (GROQ_API_KEY)", set: state.status?.keys.groq },
    { key: "tavilyApiKey", label: "Tavily Search API Key (TAVILY_API_KEY)", set: state.status?.keys.tavily },
    { key: "openaiApiKey", label: "OpenAI API Key", set: state.status?.keys.openai },
    { key: "anthropicApiKey", label: "Anthropic API Key", set: state.status?.keys.anthropic },
    { key: "googleApiKey", label: "Google Gemini API Key", set: state.status?.keys.google },
    { key: "nebiusApiKey", label: "Nebius Token Factory Key", set: state.status?.keys.nebius },
    { key: "openrouterApiKey", label: "OpenRouter API Key", set: state.status?.keys.openrouter },
    { key: "ollamaBaseUrl", label: "Ollama Local Base URL (default http://127.0.0.1:11434)", set: state.status?.ollamaRunning },
    { key: "githubToken", label: "GitHub Personal Access Token", set: state.status?.keys.github },
    { key: "slackToken", label: "Slack Bot Token", set: state.status?.keys.slack },
    { key: "notionApiKey", label: "Notion Integration Token", set: state.status?.keys.notion },
    { key: "gmailUser", label: "Gmail Address (SMTP)", set: state.status?.keys.gmail },
    { key: "gmailAppPassword", label: "Gmail App Password", set: state.status?.keys.gmail },
  ];

  return (
    <div className="mx-auto max-w-[1280px] space-y-8 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-[26px] font-bold text-ink">Multi-Model Intelligence & Credentials</h1>
          <p className="text-[14px] text-mute">Configure cloud & local LLM providers, task-complexity routing, fallback chains, and integration keys securely on the server.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" disabled={saving} onClick={() => saveAll(true)}>
            Apply Best Model to All Agents
          </Button>
          <Button variant="primary" disabled={saving} onClick={() => saveAll(false)}>
            <Save size={14} /> {saving ? "Saving…" : "Save Configuration"}
          </Button>
        </div>
      </div>

      {/* Provider Status Cards */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {state.status?.providers.map((p) => (
          <div key={p.id} className="genesis-card p-4 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-ink">{p.name}</span>
              <StatusChip tone={p.configured ? "brand" : "neutral"}>{p.configured ? "Active" : "Not set"}</StatusChip>
            </div>
            <p className="font-mono text-[11.5px] text-mute">{p.defaultModel || p.baseUrl || "—"}</p>
          </div>
        ))}
      </section>

      {/* Task-Based Routing */}
      <section className="genesis-card p-6 space-y-4">
        <Toggle
          label="Task-Based Model Routing"
          hint="Automatically selects fast, balanced, reasoning, or code models depending on each DAG task's complexity."
          checked={routing.enabled}
          onChange={(v) => setRouting((r) => ({ ...r, enabled: v }))}
        />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(["fastModel", "balancedModel", "reasoningModel", "codeModel"] as const).map((field) => (
            <Field key={field} label={field.replace("Model", " tier")}>
              <select
                className={inputClass}
                value={routing[field]}
                onChange={(e) => setRouting((r) => ({ ...r, [field]: e.target.value }))}
              >
                <option value="">Use Agent Default</option>
                {state.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} ({m.live ? "Live" : m.provider})
                  </option>
                ))}
              </select>
            </Field>
          ))}
        </div>

        {/* Ordered Cross-Provider + Local Fallback Chain */}
        <div className="border-t border-line pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[13.5px] font-medium text-ink">Ordered Fallback Models (Cloud → Local Ollama)</div>
              <p className="text-[12px] text-mute">
                Overrides automatic failover order on timeouts, rate limits, or transient provider outages. Click Save Configuration after editing.
              </p>
            </div>
            {routing.fallbackOrder.length === 0 && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const liveIds = state.models.filter((m) => m.live).map((m) => m.id);
                  const picks = [
                    liveIds.find((id) => id === "google/gemini-3.5-flash-lite"),
                    liveIds.find((id) => id === "groq/qwen/qwen3.8-27b"),
                    liveIds.find((id) => id.startsWith("ollama/")),
                  ].filter((x): x is string => Boolean(x));
                  setRouting((r) => ({ ...r, fallbackOrder: [...new Set(picks)] }));
                }}
              >
                Use Cloud + Local Default
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select className={clsx(inputClass, "max-w-sm")} value={fallbackDraft} onChange={(e) => setFallbackDraft(e.target.value)}>
              <option value="">Add fallback model (e.g. Ollama local)…</option>
              {state.models
                .filter((m) => !routing.fallbackOrder.includes(m.id))
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} ({m.live ? (m.local ? "Local Live" : "Live") : m.provider})
                  </option>
                ))}
            </select>
            <Button size="sm" variant="secondary" disabled={!fallbackDraft} onClick={() => addFallbackModel(fallbackDraft)}>
              <Plus size={13} /> Add Fallback
            </Button>
          </div>

          {routing.fallbackOrder.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {routing.fallbackOrder.map((id, i) => (
                <div key={id} className="inline-flex items-center gap-1.5 rounded-[6px] border border-line bg-app px-2.5 py-1 text-[12.5px]">
                  <span className="font-mono text-[11px] text-faint">{i + 1}.</span>
                  <span className="font-mono text-ink">{id}</span>
                  <button
                    type="button"
                    aria-label="Move up"
                    onClick={() => moveFallback(i, -1)}
                    disabled={i === 0}
                    className="text-mute hover:text-ink disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowUp size={12} />
                  </button>
                  <button
                    type="button"
                    aria-label="Move down"
                    onClick={() => moveFallback(i, 1)}
                    disabled={i === routing.fallbackOrder.length - 1}
                    className="text-mute hover:text-ink disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowDown size={12} />
                  </button>
                  <button
                    type="button"
                    aria-label="Remove fallback"
                    onClick={() => setRouting((r) => ({ ...r, fallbackOrder: r.fallbackOrder.filter((x) => x !== id) }))}
                    className="text-mute hover:text-danger cursor-pointer"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Server-side Secret Vault */}
      <section className="genesis-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-[18px] font-bold text-ink">Server Credential Vault (Never sent to browser)</h2>
          <label className="flex items-center gap-2 text-[12.5px] text-mute cursor-pointer">
            <input type="checkbox" checked={applyToCrew} onChange={(e) => setApplyToCrew(e.target.checked)} className="accent-accent" />
            Switch crew to new cloud model when saving an LLM key
          </label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {secretFields.map((f) => (
            <Field key={f.key} label={`${f.label} ${f.set ? "· Configured ✓" : ""}`}>
              <input
                type={f.key.toLowerCase().includes("url") || f.key.includes("User") ? "text" : "password"}
                className={clsx(inputClass, "font-mono text-[13px]")}
                value={secrets[f.key] ?? ""}
                onChange={(e) => setSecrets((s) => ({ ...s, [f.key]: e.target.value }))}
                placeholder={f.set ? "•••••••• (leave blank to keep)" : "Enter secret / endpoint"}
                autoComplete="off"
              />
            </Field>
          ))}
        </div>
      </section>
    </div>
  );
}

// ── 11. Scheduled Workflows View ────────────────────────────────────────

export function ScheduledWorkflowsView() {
  const { state, dispatch, toast } = useApp();
  const [name, setName] = useState("");
  const [target, setTarget] = useState(() => (state.rooms[0] ? `room:${state.rooms[0].id}` : ""));
  const [schedule, setSchedule] = useState("daily");
  const [prompt, setPrompt] = useState("");
  const [runningId, setRunningId] = useState<string | null>(null);

  const reload = async () => {
    const res = await api.schedules();
    dispatch({ type: "schedules", schedules: res.schedules, runs: res.runs });
  };

  const create = async () => {
    if (!name.trim() || !prompt.trim()) return;
    try {
      await api.createSchedule({ name, targetConversationId: target || `room:${state.rooms[0]?.id}`, schedule, prompt, enabled: true });
      setName("");
      setPrompt("");
      await reload();
      toast("Scheduled workflow created.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Failed to create schedule.");
    }
  };

  const runNow = async (id: string) => {
    setRunningId(id);
    try {
      await api.runScheduleNow(id);
      await reload();
      toast("Scheduled workflow executed and recorded.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Execution failed.");
    } finally {
      setRunningId(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-8 px-6 py-8">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-[26px] font-bold text-ink">Scheduled AI Workflows</h1>
          <p className="text-[14px] text-mute">Recurring cron/interval routines with manual Run Now, pause/resume, failure tracking, and execution history.</p>
        </div>
        <Button variant="secondary" size="sm" onClick={reload}>
          <RefreshCw size={14} /> Refresh
        </Button>
      </div>

      {/* Existing Schedules */}
      <section className="grid gap-4">
        {state.schedules.map((s) => (
          <div key={s.id} className="genesis-card p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-display text-[16px] font-bold text-ink">{s.name}</span>
                  <StatusChip tone={s.enabled ? "brand" : "neutral"}>{s.enabled ? "Active" : "Paused"}</StatusChip>
                  <StatusChip tone="indigo">{s.schedule}</StatusChip>
                  {s.lastStatus && <StatusChip tone={s.lastStatus === "completed" ? "green" : s.lastStatus === "failed" ? "red" : "amber"}>{s.lastStatus}</StatusChip>}
                </div>
                <p className="mt-1 text-[13px] text-mute">{s.prompt}</p>
                <p className="mt-1 font-mono text-[11.5px] text-faint">
                  Target: {s.targetConversationId} · Failures: {s.failureCount} · Next: {s.nextRunAt ? timeLabel(s.nextRunAt) : "—"}
                </p>
                {s.lastError && <p className="mt-1 text-[12.5px] text-danger">Last error: {s.lastError}</p>}
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="primary" disabled={runningId === s.id} onClick={() => runNow(s.id)}>
                  <Play size={13} /> {runningId === s.id ? "Running…" : "Run Now"}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    await api.toggleSchedule(s.id, !s.enabled);
                    await reload();
                  }}
                >
                  <Pause size={13} /> {s.enabled ? "Pause" : "Resume"}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    await api.deleteSchedule(s.id);
                    await reload();
                  }}
                >
                  <Trash2 size={13} />
                </Button>
              </div>
            </div>
          </div>
        ))}
      </section>

      {/* Create Schedule */}
      <section className="genesis-card p-6 space-y-4">
        <h2 className="font-display text-[17px] font-bold text-ink">New Autonomous Schedule</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Workflow Name">
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Daily MeetUniversity Digest" />
          </Field>
          <Field label="Target Room or Agent">
            <select className={inputClass} value={target} onChange={(e) => setTarget(e.target.value)}>
              {state.rooms.map((r) => (
                <option key={r.id} value={`room:${r.id}`}>
                  Room: {r.name}
                </option>
              ))}
              {state.bots.map((b) => (
                <option key={b.id} value={`dm:${b.id}`}>
                  Agent: {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Cadence (15m, hourly, daily, weekly, or cron)">
            <input className={clsx(inputClass, "font-mono")} value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder="weekly or 0 9 * * 1" />
          </Field>
        </div>
        <Field label="Instruction Prompt">
          <textarea className={clsx(inputClass, "min-h-20")} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="What should the workforce execute on each run?" />
        </Field>
        <div className="flex justify-end">
          <Button variant="primary" disabled={!name.trim() || !prompt.trim()} onClick={create}>
            Create Schedule
          </Button>
        </div>
      </section>

      {/* Run History */}
      <section className="space-y-3">
        <h2 className="font-display text-[18px] font-bold text-ink">Scheduled Execution History</h2>
        <div className="genesis-card divide-y divide-line">
          {state.scheduleRuns.map((run) => {
            const sched = state.schedules.find((s) => s.id === run.scheduleId);
            return (
              <div key={run.id} className="p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-ink">{sched?.name ?? run.scheduleId}</span>
                  <div className="flex items-center gap-2">
                    <StatusChip tone={run.status === "completed" ? "green" : run.status === "failed" ? "red" : "amber"}>{run.status}</StatusChip>
                    {run.simulated && <StatusChip tone="amber">Simulated</StatusChip>}
                    <span className="font-mono text-[11.5px] text-faint">{timeLabel(run.startedAt)}</span>
                  </div>
                </div>
                {run.error && <p className="text-[12.5px] text-danger">{run.error}</p>}
                {run.outputPreview && (
                  <div className="max-h-60 overflow-auto rounded-[6px] border border-line bg-app p-3">
                    <MarkdownView text={run.outputPreview} className="text-[13px]" />
                  </div>
                )}
              </div>
            );
          })}
          {state.scheduleRuns.length === 0 && <p className="p-5 text-[13px] text-mute">No scheduled executions recorded yet. Click Run Now on any routine above.</p>}
        </div>
      </section>
    </div>
  );
}

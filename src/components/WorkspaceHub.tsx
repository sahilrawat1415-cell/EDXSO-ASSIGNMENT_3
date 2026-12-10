"use client";

import clsx from "clsx";
import { ArrowRight, CheckCircle2, Clock, Download, GitBranch, Play, RotateCcw, ShieldAlert, ShieldCheck, Sparkles, Square, XCircle } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/client/api";
import { formatCost, formatTokens, timeLabel } from "@/lib/client/format";
import type { ExecutionTask, WorkflowRun } from "@/lib/shared/types";
import { useApp } from "./OpenCrewBotApp";
import { BotAvatar, Button, MarkdownView, RoomAvatar, StatusChip, TagChip, inputClass } from "./ui";

const BUSINESS_PRESETS = [
  {
    label: "New Business · B2B SaaS Launch",
    prompt:
      "Plan a go-to-market launch for an AI invoice automation SaaS targeting mid-market finance teams: research competitors, model target CAC/LTV, draft a 30-day launch plan, and design an outbound sequence.",
  },
  {
    label: "Demo 1 · MeetUniversity Market Intel",
    prompt:
      "Research the competitive landscape for MeetUniversity (Aspirations, Study Abroad, School Partnerships). Identify key competitors, their products, publicly available pricing, target customers, positioning, comparison table, and strategic market opportunities.",
  },
  {
    label: "Demo 2 · Aspirations Campaign (Class 11)",
    prompt:
      "Create a marketing campaign targeting Class 11 students for MeetUniversity Aspirations. Research the audience, identify key concerns, develop creative campaign concepts, prepare a 30-day content calendar, and write sample campaign assets.",
  },
  {
    label: "Demo 3 · Sales Spreadsheet Analysis",
    prompt:
      "Analyze the sales spreadsheet meetuniversity_sales_sample.csv using analyze_spreadsheet, identify conversion bottlenecks, evaluate segment performance and revenue opportunities, generate visual charts, and prepare concrete business recommendations.",
  },
  {
    label: "Demo 4 · GitHub Repo Inspection",
    prompt:
      "Inspect the GitHub repository Studio1-OSS/OpenCrewBot using github_inspect_repo and github_read_file, identify technical issues, recommend prioritized improvements, and propose a development plan (require human approval before creating issues or changes).",
  },
];

function statusTone(status: WorkflowRun["status"] | ExecutionTask["status"]) {
  if (status === "completed") return "green";
  if (status === "running" || status === "planning" || status === "consolidating") return "indigo";
  if (status === "awaiting_approval" || status === "interrupted") return "amber";
  if (status === "failed" || status === "timed_out" || status === "blocked") return "red";
  return "neutral";
}

export function WorkspaceDashboard() {
  const { state, open, setView, setPanel, toast } = useApp();
  const [goal, setGoal] = useState("");
  const [roomId, setRoomId] = useState<string>(() => state.rooms[0]?.id ?? "");
  const [launching, setLaunching] = useState(false);

  const pendingApprovals = state.approvals.filter((a) => a.status === "pending").length;
  const activeRuns = state.runs.filter((r) => ["planning", "running", "consolidating", "awaiting_approval"].includes(r.status)).length;
  const completedRuns = state.runs.filter((r) => r.status === "completed").length;

  const launchGoal = async () => {
    if (!goal.trim()) return;
    setLaunching(true);
    try {
      const targetRoomId = roomId || state.rooms[0]?.id;
      await api.startRun(targetRoomId, goal.trim());
      setGoal("");
      toast("Chief of Staff initiated multi-agent orchestration.");
      setView("tasks");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Failed to start orchestration.");
    } finally {
      setLaunching(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-10 px-6 py-8">
      {/* Hero + Chief of Staff Launcher */}
      <section className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium tracking-wider text-faint uppercase">Autonomous AI Workforce OS</span>
            <StatusChip tone={state.status?.mock ? "amber" : "brand"}>
              {state.status?.mock ? "Simulated Mock Mode" : state.status?.ollamaRunning ? "Local Ollama Live" : "Live Cloud Models"}
            </StatusChip>
          </div>
          <h1 className="font-display mt-2 text-[32px] font-bold leading-tight text-ink">Workforce Operations Command</h1>
          <p className="mt-1.5 max-w-2xl text-[15px] text-mute">
            Give one complex instruction for any business or workflow. Chief of Staff decomposes dependencies, coordinates specialized agents in parallel, gates external actions, and consolidates verified outcomes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => setPanel({ kind: "new-room" })}>
            New Room
          </Button>
          <Button variant="primary" onClick={() => setPanel({ kind: "new-bot" })}>
            <Sparkles size={15} /> Create Agent via NL
          </Button>
        </div>
      </section>

      {/* KPI Strip */}
      <section className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: "Configured Agents", value: state.bots.length, target: "chat" as const },
          { label: "Collaboration Rooms", value: state.rooms.length, target: "chat" as const },
          { label: "Reusable Skills", value: state.skills.length, target: "skills" as const },
          { label: "Workflow Runs", value: `${activeRuns} active · ${completedRuns} done`, target: "tasks" as const },
          { label: "Pending Approvals", value: pendingApprovals, target: "approvals" as const, warn: pendingApprovals > 0 },
        ].map((kpi) => (
          <button
            key={kpi.label}
            onClick={() => setView(kpi.target)}
            className="genesis-card genesis-card-interactive p-4 text-left cursor-pointer"
          >
            <span className="text-[12px] text-mute">{kpi.label}</span>
            <p className={clsx("font-display mt-1 text-[22px] font-bold", kpi.warn ? "text-[#B45309]" : "text-ink")}>{kpi.value}</p>
          </button>
        ))}
      </section>

      {/* Chief of Staff Goal Dispatcher */}
      <section className="genesis-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-[18px] font-bold text-ink">Instruct Chief of Staff</h2>
            <p className="text-[13px] text-mute">Select a collaboration room and dispatch a multi-step business goal or MeetUniversity demonstration.</p>
          </div>
          <select
            value={roomId || state.rooms[0]?.id || ""}
            onChange={(e) => setRoomId(e.target.value)}
            className="rounded-[6px] border border-line bg-app px-3 py-1.5 text-[13px] text-ink"
          >
            {state.rooms.map((r) => (
              <option key={r.id} value={r.id}>
                Room: {r.name}
              </option>
            ))}
          </select>
        </div>
        <textarea
          rows={3}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="Describe a complex business objective (e.g., Market intelligence, Class 11 campaign, Sales spreadsheet analysis, or GitHub repo audit)..."
          className={inputClass}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {BUSINESS_PRESETS.map((demo) => (
              <TagChip key={demo.label} onClick={() => setGoal(demo.prompt)}>
                {demo.label}
              </TagChip>
            ))}
          </div>
          <Button variant="primary" disabled={launching || !goal.trim()} onClick={launchGoal}>
            <Play size={14} /> {launching ? "Dispatching…" : "Launch Workforce Plan"}
          </Button>
        </div>
      </section>

      {/* Collaboration Rooms */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-[20px] font-bold text-ink">Collaboration Rooms</h2>
          <Button variant="ghost" size="sm" onClick={() => setView("chat")}>
            Open Chat Workspace <ArrowRight size={14} />
          </Button>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {state.rooms.map((room) => {
            const members = room.memberIds.map((id) => state.bots.find((b) => b.id === id)).filter(Boolean);
            return (
              <button
                key={room.id}
                onClick={() => {
                  open(`room:${room.id}`);
                  setView("chat");
                }}
                className="genesis-card genesis-card-interactive flex items-start gap-4 p-5 text-left cursor-pointer"
              >
                <RoomAvatar colors={members.map((m) => m!.color)} size={46} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-[16px] font-bold text-ink">{room.name}</span>
                    <StatusChip tone="indigo">{room.responder === "chief_of_staff" ? "Chief of Staff" : room.responder}</StatusChip>
                  </div>
                  <p className="mt-1 text-[13px] text-mute">{room.topic}</p>
                  <p className="mt-2 font-mono text-[11.5px] text-faint">
                    {members.length} agents · Project: {room.projectId ?? room.id}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Specialized Workforce Roster */}
      <section className="space-y-4">
        <h2 className="font-display text-[20px] font-bold text-ink">Workforce Roster ({state.bots.length} Agents)</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {state.bots.map((bot) => (
            <button
              key={bot.id}
              onClick={() => {
                open(`dm:${bot.id}`);
                setView("chat");
              }}
              className="genesis-card genesis-card-interactive flex flex-col p-4 text-left cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <BotAvatar bot={bot} size={40} />
                <div className="min-w-0">
                  <div className="truncate font-display text-[15px] font-bold text-ink">{bot.name}</div>
                  <div className="truncate text-[12px] text-mute">{bot.title}</div>
                </div>
              </div>
              <p className="mt-3 line-clamp-2 text-[13px] leading-snug text-mute">{bot.description}</p>
              <div className="mt-auto pt-3 flex flex-wrap items-center gap-1.5">
                <StatusChip tone={bot.approval === "full" ? "green" : bot.approval === "controlled" ? "indigo" : "amber"}>
                  {bot.approval === "full" ? "Full" : bot.approval === "controlled" ? "Controlled" : "Ask First"}
                </StatusChip>
                <span className="truncate font-mono text-[11px] text-faint">{bot.model.split("/").pop()}</span>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function durationLabel(start?: string, end?: string): string | null {
  if (!start || !end) return null;
  const ms = Math.max(0, new Date(end).getTime() - new Date(start).getTime());
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function extractRunCharts(run: WorkflowRun): string[] {
  const texts = [run.finalOutput ?? "", ...run.tasks.map((t) => t.output ?? "")].join("\n");
  return [...new Set(texts.match(/\/api\/files\/[a-zA-Z0-9._-]+\.svg/g) ?? [])];
}

function downloadRunEvidence(run: WorkflowRun, botNameById: Map<string, string>) {
  const lines = [
    `# OpenCrewBot 2.0 Execution Evidence — Run ${run.id}`,
    "",
    `- **Status:** ${run.status}`,
    `- **Goal:** ${run.goal}`,
    `- **Mode:** ${run.simulated ? "Simulated / Mixed" : "Live"}`,
    `- **Tokens / Cost:** ${formatTokens(run.totalTokens)} / ${formatCost(run.totalCostUsd) ?? "$0"}`,
    `- **Started:** ${run.startedAt ?? run.createdAt}`,
    `- **Completed:** ${run.completedAt ?? "—"}`,
    run.interruptionNote ? `- **Interruption Instruction:** ${run.interruptionNote}` : "",
    "",
    "## Task DAG",
    "",
    "| ID | Task | Agent | Depends On | Status | Model | Mode | Tools | Duration |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...run.tasks.map((t) => {
      const owner = botNameById.get(t.assignedBotId) ?? t.assignedBotId;
      const deps = t.dependsOn.join(", ") || "—";
      const tools = t.toolsUsed?.join(", ") || "—";
      const dur = durationLabel(t.startedAt, t.completedAt) ?? "—";
      return `| ${t.id} | ${t.title.replace(/\|/g, "\\|")} | ${owner} | ${deps} | ${t.status} | ${t.modelUsed ?? "—"} | ${t.simulated ? "Simulated" : "Live"} | ${tools} | ${dur} |`;
    }),
    "",
    "## Agent Collaboration Trace",
    "",
    ...run.collaboration.map((c) => `- [${c.kind}] ${c.summary} (${c.createdAt})`),
    "",
    "## Consolidated Deliverable",
    "",
    run.finalOutput || "_(No final deliverable generated yet.)_",
  ].filter((x) => x !== undefined);

  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `opencrewbot-run-${run.id}-evidence.md`;
  a.click();
  URL.revokeObjectURL(url);
}

export function TaskExecutionDashboard() {
  const { state, dispatch, toast } = useApp();
  const [filter, setFilter] = useState<"all" | "active" | "completed" | "failed">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [interruptText, setInterruptText] = useState("");
  const [busy, setBusy] = useState(false);

  const runs = state.runs.filter((r) => {
    if (filter === "active") return ["planning", "running", "consolidating", "awaiting_approval", "interrupted"].includes(r.status);
    if (filter === "completed") return r.status === "completed";
    if (filter === "failed") return r.status === "failed" || r.status === "cancelled";
    return true;
  });

  const activeRun = runs.find((r) => r.id === selectedId) ?? runs[0];

  const refreshRuns = async () => {
    const res = await api.runs();
    dispatch({ type: "runs", runs: res.runs });
  };

  const act = async (action: "cancel" | "retry" | "interrupt" | "resume", extra?: { taskId?: string; instruction?: string }) => {
    if (!activeRun) return;
    setBusy(true);
    try {
      await api.runAction(activeRun.id, action, extra);
      if (action === "interrupt") setInterruptText("");
      await refreshRuns();
      toast(`Workflow action "${action}" applied.`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-[26px] font-bold text-ink">Task Execution & History</h1>
          <p className="text-[14px] text-mute">Real-time DAG task graphs, parallel execution telemetry, failure recovery, and mid-run interruption adaptation.</p>
        </div>
        <div className="flex items-center gap-1.5">
          {(["all", "active", "completed", "failed"] as const).map((f) => (
            <TagChip key={f} active={filter === f} onClick={() => setFilter(f)}>
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </TagChip>
          ))}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        {/* Run History List */}
        <div className="genesis-card divide-y divide-line overflow-hidden self-start">
          <div className="px-4 py-3 text-[12px] font-medium text-faint uppercase">Execution Runs ({runs.length})</div>
          {runs.length === 0 && <p className="p-5 text-[13px] text-mute">No workflow runs yet. Dispatch a goal from Workspace or a Room.</p>}
          {runs.map((run) => (
            <button
              key={run.id}
              onClick={() => setSelectedId(run.id)}
              className={clsx("block w-full px-4 py-3 text-left transition-colors cursor-pointer", activeRun?.id === run.id ? "bg-active" : "hover:bg-hover")}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[12px] text-mute">{run.id}</span>
                <StatusChip tone={statusTone(run.status)}>{run.status}</StatusChip>
              </div>
              <p className="mt-1 line-clamp-2 text-[13.5px] font-medium text-ink">{run.goal}</p>
              <p className="mt-1 text-[11.5px] text-faint">
                {run.tasks.length} tasks · {timeLabel(run.createdAt)} {run.simulated ? "· Simulated" : ""}
              </p>
            </button>
          ))}
        </div>

        {/* Selected DAG Inspector */}
        {activeRun ? (
          <div className="space-y-5">
            <div className="genesis-card p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[12px] text-mute">Run {activeRun.id}</span>
                    <StatusChip tone={statusTone(activeRun.status)}>{activeRun.status}</StatusChip>
                    {activeRun.simulated && <StatusChip tone="amber">Simulated</StatusChip>}
                  </div>
                  <h2 className="font-display mt-1 text-[19px] font-bold text-ink">{activeRun.goal}</h2>
                  {activeRun.summary && <p className="mt-1 text-[13.5px] text-mute">{activeRun.summary}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => downloadRunEvidence(activeRun, new Map(state.bots.map((b) => [b.id, b.name])))}
                  >
                    <Download size={13} /> Export Evidence
                  </Button>
                  {activeRun.status === "interrupted" && (
                    <Button size="sm" variant="primary" disabled={busy} onClick={() => act("resume")}>
                      <Play size={13} /> Resume
                    </Button>
                  )}
                  {["planning", "running", "consolidating", "awaiting_approval"].includes(activeRun.status) && (
                    <Button size="sm" variant="danger" disabled={busy} onClick={() => act("cancel")}>
                      <Square size={13} /> Cancel Run
                    </Button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-4 border-t border-line pt-3 text-[12.5px] text-mute">
                <span>Tokens: {formatTokens(activeRun.totalTokens)}</span>
                <span>Cost: {formatCost(activeRun.totalCostUsd) ?? "$0"}</span>
                <span>Started: {activeRun.startedAt ? timeLabel(activeRun.startedAt) : "—"}</span>
                <span>Completed: {activeRun.completedAt ? timeLabel(activeRun.completedAt) : "—"}</span>
              </div>

              {/* Mid-run Interruption & Adaptation Control */}
              <div className="flex flex-col gap-2 rounded-[8px] border border-line bg-app p-3 sm:flex-row sm:items-center">
                <input
                  value={interruptText}
                  onChange={(e) => setInterruptText(e.target.value)}
                  placeholder="Interrupt & adapt run with a new instruction (e.g., 'Focus on Tier-2 cities and include Hindi WhatsApp outreach')..."
                  className={clsx(inputClass, "flex-1 py-2 text-[13px]")}
                />
                <Button size="sm" variant="secondary" disabled={busy || !interruptText.trim()} onClick={() => act("interrupt", { instruction: interruptText })}>
                  <GitBranch size={13} /> Interrupt & Adapt
                </Button>
              </div>
            </div>

            {/* Tasks Table */}
            <div className="genesis-card divide-y divide-line overflow-hidden">
              <div className="px-4 py-3 text-[12px] font-medium text-faint uppercase">Task DAG ({activeRun.tasks.length} steps)</div>
              {activeRun.tasks.map((task) => {
                const bot = state.bots.find((b) => b.id === task.assignedBotId);
                return (
                  <div key={task.id} className="p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="rounded-[4px] bg-raised-2 px-1.5 py-0.5 font-mono text-[11.5px] text-ink">{task.id}</span>
                        <span className="font-medium text-ink">{task.title}</span>
                        {bot && <span className="text-[12.5px] text-mute">→ {bot.name}</span>}
                      </div>
                      <div className="flex items-center gap-2">
                        {task.dependsOn.length > 0 && (
                          <span className="font-mono text-[11.5px] text-faint">after {task.dependsOn.join(", ")}</span>
                        )}
                        <StatusChip tone={statusTone(task.status)}>{task.status}</StatusChip>
                        {(task.status === "failed" || task.status === "timed_out") && (
                          <Button size="sm" variant="secondary" disabled={busy} onClick={() => act("retry", { taskId: task.id })}>
                            <RotateCcw size={12} /> Retry
                          </Button>
                        )}
                      </div>
                    </div>
                    <p className="text-[13px] text-mute">{task.description}</p>
                    {(task.modelUsed || (task.toolsUsed && task.toolsUsed.length > 0) || durationLabel(task.startedAt, task.completedAt)) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                        {task.modelUsed && (
                          <>
                            <span className="rounded-[4px] bg-raised-2 px-1.5 py-0.5 font-mono text-mute">{task.modelUsed}</span>
                            <StatusChip tone={task.simulated ? "amber" : "green"}>{task.simulated ? "Simulated" : "Live"}</StatusChip>
                          </>
                        )}
                        {durationLabel(task.startedAt, task.completedAt) && (
                          <span className="font-mono text-faint">⏱ {durationLabel(task.startedAt, task.completedAt)}</span>
                        )}
                        {(task.toolsUsed ?? []).map((tool) => (
                          <span key={tool} className="rounded-[4px] border border-line bg-app px-1.5 py-0.5 font-mono text-mute">
                            {tool}
                          </span>
                        ))}
                      </div>
                    )}
                    {task.error && <p className="rounded-[6px] bg-danger-soft px-3 py-1.5 text-[12.5px] text-danger">{task.error}</p>}
                    {task.output && (
                      <details className="rounded-[6px] border border-line bg-app px-3 py-2 text-[13px]">
                        <summary className="cursor-pointer font-medium text-ink">View task output ({task.modelUsed ?? "agent"})</summary>
                        <div className="mt-3 border-t border-line pt-3">
                          <MarkdownView text={task.output} className="text-[13.5px]" />
                        </div>
                      </details>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Collaboration Trace */}
            {activeRun.collaboration.length > 0 && (
              <div className="genesis-card p-4 space-y-2">
                <h3 className="text-[12px] font-medium text-faint uppercase">Agent Collaboration Log</h3>
                <ul className="space-y-1.5 text-[13px]">
                  {activeRun.collaboration.map((c) => (
                    <li key={c.id} className="flex items-baseline gap-2">
                      <StatusChip tone="neutral">{c.kind}</StatusChip>
                      <span className="text-ink">{c.summary}</span>
                      <span className="ml-auto font-mono text-[11px] text-faint">{timeLabel(c.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Generated Visualizations */}
            {extractRunCharts(activeRun).length > 0 && (
              <div className="genesis-card p-5 space-y-3">
                <h3 className="font-display border-b border-line pb-2 text-[15px] font-bold text-ink">Generated Data Charts</h3>
                <div className="grid gap-4 md:grid-cols-2">
                  {extractRunCharts(activeRun).map((chartUrl) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={chartUrl} src={chartUrl} alt="Generated chart" className="w-full rounded-[8px] border border-line bg-white p-1" />
                  ))}
                </div>
              </div>
            )}

            {/* Consolidated Output */}
            {activeRun.finalOutput && (
              <div className="genesis-card p-5 space-y-3">
                <h3 className="font-display border-b border-line pb-2.5 text-[16px] font-bold text-ink">Consolidated Business Deliverable</h3>
                <MarkdownView text={activeRun.finalOutput} className="text-[14.5px]" />
              </div>
            )}
          </div>
        ) : (
          <div className="genesis-card p-8 text-center text-mute">Select a workflow run to inspect its DAG and outputs.</div>
        )}
      </div>
    </div>
  );
}

export function ApprovalCentre() {
  const { state, dispatch, toast } = useApp();
  const [busyId, setBusyId] = useState<string | null>(null);
  const pending = state.approvals.filter((a) => a.status === "pending");
  const resolved = state.approvals.filter((a) => a.status !== "pending");

  const decide = async (approvalId: string, decision: "approve" | "reject" | "cancel") => {
    setBusyId(approvalId);
    try {
      await api.decideApproval(approvalId, decision);
      const refreshed = await api.approvals();
      dispatch({ type: "approvals", requests: refreshed.requests, auditLogs: refreshed.auditLogs });
      toast(decision === "approve" ? "Action approved and executed." : "Action rejected — strictly blocked from executing.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Failed to process approval.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-8 px-6 py-8">
      <div>
        <h1 className="font-display text-[26px] font-bold text-ink">Approval Centre & Security Audit</h1>
        <p className="text-[14px] text-mute">
          Enforces Ask First, Controlled Access, and Full Access permissions. Rejected actions are cryptographically/logically halted and never execute.
        </p>
      </div>

      {/* Pending Queue */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <h2 className="font-display text-[18px] font-bold text-ink">Pending Human Decisions</h2>
          <StatusChip tone={pending.length > 0 ? "amber" : "green"}>{pending.length} pending</StatusChip>
        </div>

        {pending.length === 0 && (
          <div className="genesis-card flex items-center gap-3 p-5 text-[14px] text-mute">
            <ShieldCheck size={18} className="text-[#047857]" />
            No external actions awaiting approval right now. Ask an agent to send an email, create a GitHub issue, or post to Slack to inspect an approval preview.
          </div>
        )}

        <div className="grid gap-4">
          {pending.map((req) => {
            const bot = state.bots.find((b) => b.id === req.botId);
            return (
              <div key={req.id} className="genesis-card border-warn/60 p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <ShieldAlert size={16} className="text-[#B45309]" />
                      <span className="font-display text-[16px] font-bold text-ink">{req.actionTitle}</span>
                      <StatusChip tone={req.risk === "high" ? "red" : "amber"}>{req.risk} risk</StatusChip>
                    </div>
                    <p className="mt-1 text-[13px] text-mute">
                      Requested by <strong>{bot?.name ?? req.botId}</strong> · Tool <code className="rounded bg-raised-2 px-1.5 font-mono text-[12px]">{req.toolName}</code> · {req.policyReason}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="danger" disabled={busyId === req.id} onClick={() => decide(req.id, "reject")}>
                      Reject (Block)
                    </Button>
                    <Button size="sm" variant="primary" disabled={busyId === req.id} onClick={() => decide(req.id, "approve")}>
                      Approve & Execute
                    </Button>
                  </div>
                </div>
                <div className="rounded-[8px] border border-line bg-app p-3 space-y-1.5">
                  <div className="text-[12px] font-medium text-faint uppercase">Action Preview</div>
                  <p className="text-[13.5px] text-ink">{req.preview}</p>
                  <pre className="overflow-x-auto font-mono text-[12px] text-mute">{req.argsJson}</pre>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Resolved Decisions */}
      {resolved.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-[18px] font-bold text-ink">Recent Decisions</h2>
          <div className="genesis-card divide-y divide-line">
            {resolved.slice(0, 15).map((req) => (
              <div key={req.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[13px]">
                <div className="flex items-center gap-2.5">
                  {req.status === "rejected" || req.status === "cancelled" ? (
                    <XCircle size={16} className="text-danger" />
                  ) : req.status === "executed" ? (
                    <CheckCircle2 size={16} className="text-[#047857]" />
                  ) : (
                    <Clock size={16} className="text-mute" />
                  )}
                  <span className="font-medium text-ink">{req.actionTitle}</span>
                  <span className="font-mono text-[12px] text-mute">({req.toolName})</span>
                </div>
                <div className="flex items-center gap-2">
                  <StatusChip tone={req.status === "rejected" ? "red" : req.status === "executed" ? "green" : "neutral"}>{req.status}</StatusChip>
                  <span className="font-mono text-[11.5px] text-faint">{timeLabel(req.resolvedAt || req.createdAt)}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Audit Log */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display text-[18px] font-bold text-ink">Append-Only Security Audit Log</h2>
          <StatusChip tone="brand">SQLite Trigger + SHA-256 Chain</StatusChip>
        </div>
        <div className="genesis-card overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-line bg-app text-[11.5px] text-faint uppercase">
              <tr>
                <th className="px-4 py-2.5">Time</th>
                <th className="px-4 py-2.5">Agent</th>
                <th className="px-4 py-2.5">Tool</th>
                <th className="px-4 py-2.5">Mode</th>
                <th className="px-4 py-2.5">Decision</th>
                <th className="px-4 py-2.5">Executed?</th>
                <th className="px-4 py-2.5">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {state.auditLogs.map((entry) => {
                const bot = state.bots.find((b) => b.id === entry.botId);
                return (
                  <tr key={entry.id} className="hover:bg-hover">
                    <td className="px-4 py-2.5 font-mono text-[12px] text-faint whitespace-nowrap">{timeLabel(entry.timestamp)}</td>
                    <td className="px-4 py-2.5 font-medium text-ink">{bot?.name ?? entry.botId}</td>
                    <td className="px-4 py-2.5 font-mono text-[12px] text-mute">{entry.toolName}</td>
                    <td className="px-4 py-2.5">{entry.approvalMode}</td>
                    <td className="px-4 py-2.5">
                      <StatusChip tone={entry.decision === "rejected" || entry.decision === "blocked" ? "red" : entry.decision === "executed" ? "green" : "neutral"}>
                        {entry.decision}
                      </StatusChip>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[12px]">{entry.executed ? "YES" : "NO"}</td>
                    <td className="px-4 py-2.5 text-mute">{entry.detail}</td>
                  </tr>
                );
              })}
              {state.auditLogs.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-mute">
                    No tool audit events logged yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

// Intelligent Chief of Staff & Multi-Agent Collaboration Engine (Modules A & C):
// 1. Analyzes complex natural-language requests.
// 2. Decomposes goals into a multi-agent Task DAG (parallel + sequential tasks).
// 3. Selects best agents & required skills across the workforce.
// 4. Executes via executor.ts with collaboration events (delegate, research_share, challenge, verify).
// 5. Consolidates all outputs into one unified executive deliverable + updates shared memory.
// 6. Handles mid-run interruption & dynamic replanning cleanly.
import { Agent } from "@mastra/core/agent";
import { randomUUID } from "node:crypto";
import type { Bot, ChatMessage, ConversationId, ExecutionTask, Room, TaskComplexity, WorkflowRun } from "@/lib/shared/types";
import { getRoom, getWorkflowRun, listBots, saveMessage } from "./db";
import { publish } from "./bus";
import { isModelConfigured, listFallbackModelIds, resolveExecutionModel } from "./models";
import { appendScopedMemory, ensureInitialSharedMemory, sharedMemoryForPrompt } from "./memory-files";
import { abortRunForInterruption, persistAndEmitRun, runDagTasks } from "./executor";
import { executeTaskWithAgent, generateOllamaDirect } from "./runtime";
import { getIntegrationCredentials } from "./integrations";
import { listArtifactFiles } from "./spreadsheet";

interface PlannedTaskDraft {
  id: string;
  title: string;
  description: string;
  assignedBotHandle: string;
  dependsOn: string[];
  requiredSkills: string[];
  complexity: TaskComplexity;
  approvalRequired?: boolean;
}

const COMPLEX_SIGNAL =
  /\b(research|competitor|landscape|campaign|content calendar|spreadsheet|sales|bottleneck|github|repository|code review|plan|strategy|report|analy[sz]e|build|audit|workflow|compare|multi|team)\b/i;

export function shouldUseChiefOfStaff(room: Room, text: string, hasExplicitSingleMention: boolean): boolean {
  if (hasExplicitSingleMention) return false;
  if (room.responder === "chief_of_staff") return true;
  if (room.responder === "auto" && COMPLEX_SIGNAL.test(text) && text.length > 32) return true;
  return false;
}

function extractJsonObject(raw: string): unknown | null {
  const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Deterministic fallback DAG decomposition when LLM JSON is unavailable or in mock mode. */
function heuristicTaskPlan(goal: string, roster: Bot[], chief: Bot): PlannedTaskDraft[] {
  const specialists = roster.filter((b) => b.id !== chief.id);
  const pool = specialists.length ? specialists : roster;

  const findBySkillOrRole = (preferredHandles: string[], skills: string[], fallback: Bot) =>
    pool.find((b) => preferredHandles.includes(b.handle.toLowerCase())) ??
    pool.find((b) => skills.some((s) => b.skills.includes(s))) ??
    fallback;

  const scout = findBySkillOrRole(["scout"], ["market-research", "competitor-analysis"], pool[0] ?? chief);
  const pulse = findBySkillOrRole(["pulse"], ["data-analysis", "financial-modelling"], scout);
  const quill = findBySkillOrRole(["quill"], ["email-drafting", "presentation-creation"], pool[0] ?? chief);
  const forge = findBySkillOrRole(["forge"], ["code-review"], pool[0] ?? chief);
  const relay = findBySkillOrRole(["relay"], ["lead-generation", "email-drafting"], quill);
  const verifier = findBySkillOrRole(["verifier"], ["competitor-analysis", "code-review"], pool[0] ?? chief);

  const g = goal.toLowerCase();
  const tasks: PlannedTaskDraft[] = [];

  if (/\b(github|repo|repository|code|bug|issue|technical)\b/.test(g)) {
    tasks.push(
      {
        id: "t1",
        title: "Inspect Repository Structure & Issues",
        description: `Use github_inspect_repo and github_read_file to inspect the target repository in the user's request (${goal}). Capture actual files, architecture, and open issues.`,
        assignedBotHandle: forge.handle,
        dependsOn: [],
        requiredSkills: ["code-review"],
        complexity: "code",
      },
      {
        id: "t2",
        title: "Security & Architecture Risk Challenge",
        description: `Review findings from t1, verify issue severity, challenge weak assumptions, and draft concrete prioritized fixes with human-approval gates before any repo changes.`,
        assignedBotHandle: verifier.handle,
        dependsOn: ["t1"],
        requiredSkills: ["code-review"],
        complexity: "reasoning",
        approvalRequired: true,
      },
    );
  }

  if (/\b(spreadsheet|csv|xlsx|sales|funnel|conversion|bottleneck|revenue)\b/.test(g)) {
    tasks.push(
      {
        id: "t1",
        title: "Quantitative Spreadsheet & Funnel Analysis",
        description: `Run analyze_spreadsheet on the relevant dataset (default meetuniversity_sales_sample.csv unless another filename is specified). Compute conversion rates, segment revenue, bottlenecks, and generate SVG charts.`,
        assignedBotHandle: pulse.handle,
        dependsOn: [],
        requiredSkills: ["data-analysis", "financial-modelling"],
        complexity: "code",
      },
      {
        id: "t2",
        title: "Strategic Commercial Recommendations",
        description: `Use the exact numbers and bottlenecks from t1 to produce revenue recovery actions, pricing/channel reallocations, and 30-day KPI targets.`,
        assignedBotHandle: chief.handle,
        dependsOn: ["t1"],
        requiredSkills: ["financial-modelling"],
        complexity: "reasoning",
      },
    );
  }

  if (/\b(campaign|marketing|class 11|aspirations|content calendar|social|launch)\b/.test(g)) {
    tasks.push(
      {
        id: "t1",
        title: "Audience & Pain-Point Research",
        description: `Research the target audience and product positioning for: ${goal}. Identify core student/parent concerns, objections, and high-trust channels.`,
        assignedBotHandle: scout.handle,
        dependsOn: [],
        requiredSkills: ["market-research"],
        complexity: "balanced",
      },
      {
        id: "t2",
        title: "Lead Funnel & Growth Hooks",
        description: `Design lead magnets, referral mechanics, and conversion triggers aligned with: ${goal}.`,
        assignedBotHandle: relay.handle,
        dependsOn: [],
        requiredSkills: ["lead-generation"],
        complexity: "balanced",
      },
      {
        id: "t3",
        title: "Campaign Strategy, 30-Day Calendar & Sample Assets",
        description: `Combine audience research (t1) and growth hooks (t2) to build creative campaign concepts, a 30-day content calendar, and sample email/social copy drafts.`,
        assignedBotHandle: quill.handle,
        dependsOn: ["t1", "t2"],
        requiredSkills: ["email-drafting", "presentation-creation"],
        complexity: "reasoning",
      },
    );
  }

  if (tasks.length === 0) {
    // General complex goal (e.g. Demo 1 Market Intelligence or arbitrary Final Evaluation Challenge)
    tasks.push(
      {
        id: "t1",
        title: "Primary Web & Landscape Research",
        description: `Gather live sourced facts, competitor offerings, pricing, and positioning relevant to: ${goal}. Cite every URL.`,
        assignedBotHandle: scout.handle,
        dependsOn: [],
        requiredSkills: ["market-research", "competitor-analysis"],
        complexity: "balanced",
      },
      {
        id: "t2",
        title: "Analytical Benchmarking & Quantitative Framing",
        description: `Analyze segment positioning, pricing dynamics, and commercial whitespace relevant to: ${goal}.`,
        assignedBotHandle: pulse.handle,
        dependsOn: [],
        requiredSkills: ["competitor-analysis", "financial-modelling"],
        complexity: "balanced",
      },
      {
        id: "t3",
        title: "Independent Critique & Verification",
        description: `Cross-check claims from t1 and t2, flag unverified assumptions or gaps, and validate comparison matrix accuracy.`,
        assignedBotHandle: verifier.handle,
        dependsOn: ["t1", "t2"],
        requiredSkills: ["competitor-analysis"],
        complexity: "reasoning",
      },
      {
        id: "t4",
        title: "Executive Deliverable Drafting",
        description: `Draft the structured comparison tables, strategic opportunities, and actionable recommendations using verified inputs from t1-t3.`,
        assignedBotHandle: quill.handle,
        dependsOn: ["t3"],
        requiredSkills: ["presentation-creation"],
        complexity: "reasoning",
      },
    );
  }

  return tasks;
}

export async function planTasksWithChief(
  goal: string,
  chief: Bot,
  roster: Bot[],
  roomId?: string,
  projectId?: string,
): Promise<{ summary: string; tasks: PlannedTaskDraft[]; simulated: boolean }> {
  const { modelId, mastraModel, simulated } = await resolveExecutionModel(chief, "fast");

  if (simulated) {
    return {
      summary: "Multi-agent execution plan generated (offline planner).",
      tasks: heuristicTaskPlan(goal, roster, chief),
      simulated: true,
    };
  }

  const [shared, creds, artifacts] = [
    sharedMemoryForPrompt(roomId, projectId),
    await getIntegrationCredentials(),
    listArtifactFiles().slice(0, 8).map((f) => f.name),
  ];
  const rosterDesc = roster
    .map((b) => {
      const roleFlags = [
        b.id === chief.id ? "Chief of Staff" : "",
        b.tools.webSearch ? "web-search" : "no-web-search",
        b.tools.dataAnalysis ? "csv/xlsx-analytics" : "",
      ]
        .filter(Boolean)
        .join(", ");
      return `- @${b.handle} (${b.name} — ${b.title}) [${roleFlags}]: skills=[${b.skills.join(", ")}], description="${b.description}"`;
    })
    .join("\n");
  const liveToolsDesc = [
    creds.tavilyKey ? "web_search/read_page/crawl_site (Tavily Live)" : "web_search/read_page (Keyless HTTP)",
    "github_inspect_repo/github_read_file (GitHub API)",
    `analyze_spreadsheet/generate_chart (artifacts: ${artifacts.join(", ") || "none"})`,
    "memory_read/memory_add/memory_edit",
  ].join(", ");

  const plannerPrompt = [
    "You are the Chief of Staff orchestrator. Decompose the user's request into a concrete DAG of 3 to 4 tasks assigned to the best specialists.",
    "Maximize parallelism: independent tasks MUST have dependsOn: [] so they execute concurrently.",
    "Always assign tasks ONLY to @handles present in the Available Workforce Roster above. Prefer web-enabled specialists for live web/pricing/lock-in research, data-analytics specialists for CSV/XLSX spreadsheets, and reserve the Chief of Staff for final synthesis or when no other specialist is in the room.",
    "Include an independent critique/verification step (typically `verifier`) before final synthesis whenever facts, competitors, code, or spreadsheets are evaluated.",
    "Use complexity \"balanced\" for research/data/coding tasks that call tools, \"fast\" for writing/synthesis, and \"reasoning\" for verification.",
    "Return ONLY valid JSON matching this exact shape:",
    `{
  "summary": "1-2 sentence orchestration strategy",
  "tasks": [
    {
      "id": "t1",
      "title": "Short task title",
      "description": "Specific actionable instructions naming the exact live tools/files to inspect",
      "assignedBotHandle": "handle_from_roster",
      "dependsOn": [],
      "requiredSkills": ["market-research"],
      "complexity": "fast" | "balanced" | "reasoning" | "code",
      "approvalRequired": false
    }
  ]
}`,
    "",
    `Live Tools & Workspace Files: ${liveToolsDesc}`,
    `Available Workforce Roster:\n${rosterDesc}`,
    shared.projectText ? `Project Memory:\n${shared.projectText.slice(0, 1500)}` : "",
    `User Request:\n${goal}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const plannerModels = [{ modelId, mastraModel }];
  for (const fb of await listFallbackModelIds(modelId, "fast")) {
    if (await isModelConfigured(fb)) {
      const next = await resolveExecutionModel({ ...chief, model: fb, fallbackModels: [] }, "fast", true);
      if (!next.simulated) plannerModels.push({ modelId: next.modelId, mastraModel: next.mastraModel });
    }
  }

  for (const cand of plannerModels) {
    const plannerTimeoutMs = cand.modelId.startsWith("ollama/") ? 28_000 : 18_000;
    const plannerAc = new AbortController();
    let plannerTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      let outText = "";
      if (cand.modelId.startsWith("ollama/")) {
        const res = await generateOllamaDirect({
          modelId: cand.modelId,
          system: "Return strict valid JSON only. No commentary outside JSON.",
          prompt: plannerPrompt,
          timeoutMs: plannerTimeoutMs,
          maxTokens: 700,
        });
        outText = res.text;
      } else {
        const planner = new Agent({
          id: `planner-${chief.id}`,
          name: `${chief.name} Planner`,
          instructions: "Return strict valid JSON only. No markdown commentary outside JSON.",
          model: cand.mastraModel,
          maxRetries: 0,
        });
        const out = await Promise.race([
          planner.generate(plannerPrompt, {
            modelSettings: cand.modelId.startsWith("groq/") ? { maxOutputTokens: 850 } : undefined,
            abortSignal: plannerAc.signal,
          }),
          new Promise<never>((_, rej) => {
            plannerTimer = setTimeout(() => {
              const err = new Error("Planner timed out");
              plannerAc.abort(err);
              rej(err);
            }, plannerTimeoutMs);
          }),
        ]);
        outText = out.text;
      }
      const parsed = extractJsonObject(outText) as { summary?: string; tasks?: PlannedTaskDraft[] } | null;
      if (parsed && Array.isArray(parsed.tasks) && parsed.tasks.length >= 1) {
        return {
          summary: parsed.summary || `Chief of Staff (${cand.modelId}) decomposed the goal into ${parsed.tasks.length} tasks.`,
          tasks: parsed.tasks.slice(0, 8),
          simulated: false,
        };
      }
    } catch {
      // Try next configured planner candidate cleanly
    } finally {
      if (plannerTimer) clearTimeout(plannerTimer);
    }
  }

  return {
    summary: `Chief of Staff decomposed the goal into parallel & sequential specialist tasks.`,
    tasks: heuristicTaskPlan(goal, roster, chief),
    simulated: false,
  };
}

function renderProgressMarkdown(run: WorkflowRun, botsById: Map<string, Bot>): string {
  const statusBadge = (s: ExecutionTask["status"]) => {
    switch (s) {
      case "completed":
        return "✅ Done";
      case "running":
        return "⏳ Running";
      case "awaiting_approval":
        return "🛡️ Awaiting Approval";
      case "failed":
        return "❌ Failed";
      case "timed_out":
        return "⏱️ Timed Out";
      case "blocked":
        return "🚫 Blocked";
      case "cancelled":
        return "⏹️ Cancelled";
      default:
        return "○ Pending";
    }
  };

  const rows = run.tasks
    .map((t) => {
      const bot = botsById.get(t.assignedBotId);
      const deps = t.dependsOn.length ? t.dependsOn.join(", ") : "— (parallel)";
      return `| \`${t.id}\` | **${t.title}** | ${bot?.name ?? t.assignedBotId} | ${deps} | ${statusBadge(t.status)} |`;
    })
    .join("\n");

  const header = [
    `**Chief of Staff Orchestration Plan** \`Run ${run.id}\`${run.simulated ? " · `[Simulated/Mixed Mode]`" : ""}`,
    run.summary ? `> ${run.summary}` : "",
    "",
    "| Task | Workstream | Owner | Depends On | Status |",
    "| --- | --- | --- | --- | --- |",
    rows,
  ]
    .filter((l) => l !== undefined)
    .join("\n");

  if (run.finalOutput) {
    return `${header}\n\n---\n\n${run.finalOutput}`;
  }
  return header;
}

async function consolidateOutputs(run: WorkflowRun, chief: Bot, botsById: Map<string, Bot>): Promise<string> {
  const completedSections = run.tasks
    .map((t) => {
      const owner = botsById.get(t.assignedBotId)?.name ?? t.assignedBotId;
      if (t.status === "completed" && t.output) {
        return `## ${t.id}: ${t.title} (by ${owner}, model: ${t.modelUsed ?? "agent"})\n${t.output.slice(0, 4500)}`;
      }
      return `## ${t.id}: ${t.title} (by ${owner} — ${t.status})\nError/Note: ${t.error ?? "Not completed"}`;
    })
    .join("\n\n");

  const { simulated } = await resolveExecutionModel(chief, "reasoning");
  if (simulated) {
    return [
      `## Consolidated Executive Deliverable`,
      `**Goal:** ${run.goal}`,
      run.interruptionNote ? `**Adapted for Mid-Run Instruction:** ${run.interruptionNote}` : "",
      "",
      completedSections,
      "",
      `*Note: Consolidated while in offline/mock mode. Any live tool outputs (spreadsheets, GitHub API, web fetch) above reflect real local/remote tool calls.*`,
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  const synthPrompt = [
    `You are ${chief.name}, Chief of Staff. Consolidate the completed specialist findings below into ONE clean, executive-ready Markdown deliverable for the user's goal.`,
    "Strict quality rules:",
    "1. Use clear sections (Executive Summary, Structured Findings / Markdown Comparison Table when comparing options, Strategic Opportunities & Action Plan, Verified Sources).",
    "2. Preserve exact metrics, prices, counts, file/chart references, and clickable Markdown URLs from the specialist outputs. Never invent missing figures—label undisclosed data explicitly.",
    "3. Call out any failed tasks, caveats raised by Verifier, or actions awaiting human approval.",
    "4. Output raw Markdown directly—NEVER wrap the response inside a ```markdown fenced code block.",
    `Original Goal: ${run.goal}`,
    run.interruptionNote ? `Mid-Run Instruction Update: ${run.interruptionNote}` : "",
    "",
    completedSections,
  ]
    .filter(Boolean)
    .join("\n\n");

  const res = await executeTaskWithAgent({
    bot: chief,
    prompt: synthPrompt,
    complexity: completedSections.length > 10_000 ? "balanced" : "fast",
    conversationId: run.conversationId,
    runId: run.id,
    roomId: run.roomId,
    timeoutMs: 180_000,
    disableTools: true,
  });

  run.totalTokens += res.tokensUsed;
  run.totalCostUsd += res.costUsd ?? 0;
  return res.text;
}

export async function orchestrateRoomGoal(
  room: Room,
  goalText: string,
  options?: { conversationId?: ConversationId; updateExistingRun?: WorkflowRun },
): Promise<WorkflowRun> {
  const conversationId = options?.conversationId ?? `room:${room.id}`;
  const allBots = await listBots();
  const botsById = new Map(allBots.map((b) => [b.id, b]));
  const members = room.memberIds.map((id) => botsById.get(id)).filter((b): b is Bot => Boolean(b));
  const roster = members.length ? members : allBots;
  const chief =
    roster.find((b) => b.isChiefOfStaff) ??
    roster.find((b) => b.id === room.leadId) ??
    allBots.find((b) => b.isChiefOfStaff) ??
    roster[0];

  if (!chief) throw new Error("No agents configured in workspace.");

  ensureInitialSharedMemory(room.id, room.name, room.projectId ?? room.id);

  let run: WorkflowRun;
  if (options?.updateExistingRun) {
    run = options.updateExistingRun;
  } else {
    const runId = randomUUID().slice(0, 10);
    run = {
      id: runId,
      conversationId,
      roomId: room.id,
      chiefBotId: chief.id,
      goal: goalText,
      status: "planning",
      summary: `${chief.name} is decomposing the goal and assigning specialists...`,
      tasks: [],
      collaboration: [],
      createdAt: new Date().toISOString(),
      totalTokens: 0,
      totalCostUsd: 0,
      simulated: false,
    };
    await persistAndEmitRun(run);

    const plan = await planTasksWithChief(goalText, chief, roster, room.id, room.projectId ?? room.id);
    const byHandle = new Map(roster.map((b) => [b.handle.toLowerCase(), b]));
    const byName = new Map(roster.map((b) => [b.name.toLowerCase(), b]));
    const tasks: ExecutionTask[] = plan.tasks.map((draft, idx) => {
      const rawKey = (draft.assignedBotHandle || "").replace(/^@/, "").split(/[(\s]/)[0].trim().toLowerCase();
      const skills = Array.isArray(draft.requiredSkills) ? draft.requiredSkills : [];
      const assigned =
        byHandle.get(rawKey) ??
        byName.get(rawKey) ??
        roster.find((b) => b.id !== chief.id && skills.some((s) => b.skills.includes(s))) ??
        roster.find((b) => b.id !== chief.id) ??
        chief;
      return {
        id: draft.id || `t${idx + 1}`,
        runId,
        title: draft.title,
        description: draft.description,
        assignedBotId: assigned.id,
        dependsOn: Array.isArray(draft.dependsOn) ? draft.dependsOn : [],
        requiredSkills: Array.isArray(draft.requiredSkills) ? draft.requiredSkills : [],
        complexity: draft.complexity || "balanced",
        status: "pending",
        approvalRequired: Boolean(draft.approvalRequired),
        retryCount: 0,
        maxRetries: 1,
        timeoutMs: 75_000,
      };
    });

    run = {
      ...run,
      summary: plan.summary,
      tasks,
      collaboration: [
        {
          id: randomUUID().slice(0, 10),
          runId,
          fromBotId: chief.id,
          kind: "plan",
          summary: `${chief.name} planned ${tasks.length} tasks across ${new Set(tasks.map((t) => t.assignedBotId)).size} agents.`,
          createdAt: new Date().toISOString(),
        },
      ],
      simulated: plan.simulated,
    };
  }

  const chatMsg: ChatMessage = {
    id: randomUUID(),
    conversationId,
    role: "bot",
    botId: chief.id,
    createdAt: new Date().toISOString(),
    status: "streaming",
    parts: [{ kind: "text", text: renderProgressMarkdown(run, botsById) }],
    route: { by: "chief_of_staff", runId: run.id },
  };
  await saveMessage(chatMsg);
  publish({ type: "message", message: chatMsg });
  publish({ type: "running", conversationId, botIds: [chief.id] });

  const syncChat = async (current: WorkflowRun) => {
    chatMsg.parts = [{ kind: "text", text: renderProgressMarkdown(current, botsById) }];
    await saveMessage(chatMsg);
    publish({ type: "message", message: chatMsg });
  };

  try {
    await runDagTasks(run, { onProgress: syncChat });

    if (run.status !== "cancelled" && run.status !== "interrupted") {
      run.status = "consolidating";
      await persistAndEmitRun(run);
      run.finalOutput = await consolidateOutputs(run, chief, botsById);
      run.status = run.tasks.every((t) => t.status === "completed") || run.tasks.some((t) => t.status === "completed") ? "completed" : "failed";
      run.completedAt = new Date().toISOString();
      await persistAndEmitRun(run);

      // Persist distilled decision/context into Shared Project Memory with provenance!
      const projectScope = `project:${room.projectId ?? room.id}` as const;
      appendScopedMemory(
        projectScope,
        `Completed run ${run.id} for goal "${run.goal.slice(0, 90)}" (${run.tasks.filter((t) => t.status === "completed").length}/${run.tasks.length} tasks succeeded).`,
        "Historical Task Context",
        { by: `${chief.name} (Chief of Staff)`, why: `WorkflowRun ${run.id}` },
      );

      chatMsg.status = "done";
      chatMsg.usage = { input: 0, output: run.totalTokens, costUsd: run.totalCostUsd };
      await syncChat(run);
    } else {
      chatMsg.status = "stopped";
      await syncChat(run);
    }
    return run;
  } catch (error) {
    run.status = "failed";
    run.error = error instanceof Error ? error.message : String(error);
    run.completedAt = new Date().toISOString();
    await persistAndEmitRun(run);
    chatMsg.status = "error";
    chatMsg.error = run.error;
    await saveMessage(chatMsg);
    publish({ type: "message", message: chatMsg });
    return run;
  } finally {
    publish({ type: "running", conversationId, botIds: [] });
  }
}

/** Interrupt an active or interrupted WorkflowRun with a new instruction and resume seamlessly. */
export async function interruptAndAdaptWorkflowRun(
  runId: string,
  newInstruction: string,
  options?: { onPersisted?: (run: WorkflowRun) => void },
): Promise<WorkflowRun> {
  const existing = await getWorkflowRun(runId);
  if (!existing) throw new Error("Workflow run not found.");

  abortRunForInterruption(runId);
  existing.status = "interrupted";
  existing.interruptionNote = newInstruction.trim();

  const allBots = await listBots();
  const chief = allBots.find((b) => b.id === existing.chiefBotId) ?? allBots[0];
  const room = existing.roomId ? await getRoom(existing.roomId) : null;

  // Reset incomplete tasks so they run with the adapted instruction; keep completed tasks intact!
  for (const t of existing.tasks) {
    if (t.status !== "completed") {
      t.status = "pending";
      t.error = undefined;
    }
  }

  // Append an explicit adaptation task if all previous tasks had already finished.
  if (existing.tasks.every((t) => t.status === "completed")) {
    const adaptId = `t${existing.tasks.length + 1}`;
    existing.tasks.push({
      id: adaptId,
      runId: existing.id,
      title: "Adapt Deliverable to New Instruction",
      description: `Apply the user's new interruption instruction ("${newInstruction.trim()}") on top of prior completed outputs.`,
      assignedBotId: chief.id,
      dependsOn: existing.tasks.map((t) => t.id),
      requiredSkills: [],
      complexity: "reasoning",
      status: "pending",
      approvalRequired: false,
      retryCount: 0,
      maxRetries: 1,
      timeoutMs: 75_000,
    });
  }

  existing.collaboration.push({
    id: randomUUID().slice(0, 10),
    runId: existing.id,
    fromBotId: chief.id,
    kind: "interrupt",
    summary: `Interrupted and adapted plan for new instruction: "${newInstruction.trim().slice(0, 120)}"`,
    createdAt: new Date().toISOString(),
  });
  await persistAndEmitRun(existing);
  options?.onPersisted?.(structuredClone(existing));

  if (room) {
    return orchestrateRoomGoal(room, existing.goal, { conversationId: existing.conversationId, updateExistingRun: existing });
  }
  return runDagTasks(existing);
}

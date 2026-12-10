// Autonomous Task Execution Engine (Module D):
// Persists WorkflowRuns & ExecutionTasks to SQLite, runs independent DAG tasks
// in parallel, handles timeouts, retries, failure recovery, cancellation, and mid-run interruption.
import { randomUUID } from "node:crypto";
import type { Bot, CollaborationEvent, ExecutionTask, WorkflowRun } from "@/lib/shared/types";
import { getBot, getRoom, getWorkflowRun, listBots, listWorkflowRuns, saveWorkflowRun } from "./db";
import { publish } from "./bus";
import { executeTaskWithAgent } from "./runtime";

const g = globalThis as unknown as {
  __opencrewbotActiveRuns?: Map<string, AbortController>;
};
const activeRuns = (g.__opencrewbotActiveRuns ??= new Map());

function emitRun(run: WorkflowRun): void {
  publish({ type: "run-updated", run: structuredClone(run) });
}

export async function persistAndEmitRun(run: WorkflowRun): Promise<void> {
  await saveWorkflowRun(run);
  emitRun(run);
}

/** Break any cyclic or nonexistent task dependencies so execution can never deadlock. */
export function sanitizeDag(tasks: ExecutionTask[]): ExecutionTask[] {
  const ids = new Set(tasks.map((t) => t.id));
  const cleaned = tasks.map((t) => ({
    ...t,
    dependsOn: [...new Set(t.dependsOn.filter((d) => d !== t.id && ids.has(d)))],
  }));

  // Kahn's algorithm cycle guard: remove edges that form cycles.
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const t of cleaned) {
    inDegree.set(t.id, t.dependsOn.length);
    for (const d of t.dependsOn) {
      dependents.set(d, [...(dependents.get(d) ?? []), t.id]);
    }
  }
  const queue = cleaned.filter((t) => (inDegree.get(t.id) ?? 0) === 0).map((t) => t.id);
  const visited = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    visited.add(id);
    for (const dep of dependents.get(id) ?? []) {
      const next = (inDegree.get(dep) ?? 1) - 1;
      inDegree.set(dep, next);
      if (next === 0) queue.push(dep);
    }
  }
  if (visited.size < cleaned.length) {
    for (const t of cleaned) {
      if (!visited.has(t.id)) {
        t.dependsOn = t.dependsOn.filter((d) => visited.has(d));
      }
    }
  }
  return cleaned;
}

function buildTaskPrompt(run: WorkflowRun, task: ExecutionTask, allTasks: ExecutionTask[], botsById: Map<string, Bot>): string {
  const upstream = task.dependsOn
    .map((id) => allTasks.find((t) => t.id === id))
    .filter((t): t is ExecutionTask => Boolean(t && t.output))
    .map((t) => {
      const author = botsById.get(t.assignedBotId)?.name ?? t.assignedBotId;
      return `### Upstream Output from ${author} — "${t.title}"\n${(t.output || "").slice(0, 1600)}`;
    })
    .join("\n\n");

  const interruption = run.interruptionNote ? `\n\n## UPDATED USER INSTRUCTION (Interruption)\n${run.interruptionNote}\nIncorporate this adjustment strictly.` : "";

  return [
    `## Overall Workforce Goal\n${run.goal}`,
    `## Your Assigned Task (${task.id}): ${task.title}\n${task.description}`,
    task.requiredSkills.length ? `Required Skills: ${task.requiredSkills.join(", ")}` : "",
    upstream ? `## Inputs From Teammates\n${upstream}` : "",
    interruption,
    "GROUNDING RULES: Call your live tools (`web_search`, `read_page`, `analyze_spreadsheet`, `github_inspect_repo`, `memory_read`) BEFORE asserting facts. Cite exact URLs, figures, and filenames returned by your tools or upstream outputs. Never invent prices, stats, or links—state \"Not publicly disclosed\" if unavailable.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function addCollab(run: WorkflowRun, event: Omit<CollaborationEvent, "id" | "runId" | "createdAt">) {
  run.collaboration.push({
    id: randomUUID().slice(0, 10),
    runId: run.id,
    createdAt: new Date().toISOString(),
    ...event,
  });
}

export async function runDagTasks(
  run: WorkflowRun,
  options?: {
    onProgress?: (run: WorkflowRun) => Promise<void> | void;
    runTask?: typeof executeTaskWithAgent;
  },
): Promise<WorkflowRun> {
  const invokeTask = options?.runTask ?? executeTaskWithAgent;
  run.tasks = sanitizeDag(run.tasks);
  if (!run.startedAt) run.startedAt = new Date().toISOString();
  run.status = "running";
  await persistAndEmitRun(run);
  await options?.onProgress?.(run);

  const ac = new AbortController();
  activeRuns.set(run.id, ac);

  const room = run.roomId ? await getRoom(run.roomId) : null;
  const projectId = room?.projectId ?? run.roomId;

  try {
    while (!ac.signal.aborted) {
      const taskMap = new Map(run.tasks.map((t) => [t.id, t]));

      // Mark tasks whose dependencies permanently failed/cancelled as blocked.
      let blockedAny = false;
      for (const task of run.tasks) {
        if (task.status !== "pending") continue;
        const failedDep = task.dependsOn
          .map((id) => taskMap.get(id))
          .find((d) => d && (d.status === "failed" || d.status === "timed_out" || d.status === "blocked" || d.status === "cancelled"));
        if (failedDep) {
          task.status = "blocked";
          task.error = `Blocked because upstream task "${failedDep.title}" ended with status "${failedDep.status}".`;
          blockedAny = true;
        }
      }
      if (blockedAny) {
        await persistAndEmitRun(run);
        await options?.onProgress?.(run);
      }

      // Find all tasks ready to execute in parallel right now.
      const ready = run.tasks.filter(
        (t) =>
          t.status === "pending" &&
          t.dependsOn.every((depId) => taskMap.get(depId)?.status === "completed"),
      );

      if (ready.length === 0) break;

      const allBots = await listBots();
      const botsById = new Map(allBots.map((b) => [b.id, b]));

      // Launch independent tasks concurrently!
      await Promise.all(
        ready.map(async (task) => {
          const assignedBot = (await getBot(task.assignedBotId)) ?? allBots[0];
          if (!assignedBot) {
            task.status = "failed";
            task.error = "No agent available to execute this task.";
            return;
          }

          task.status = "running";
          task.startedAt = new Date().toISOString();
          addCollab(run, {
            taskId: task.id,
            fromBotId: run.chiefBotId,
            toBotId: assignedBot.id,
            kind: "delegate",
            summary: `Delegated "${task.title}" to ${assignedBot.name}.`,
          });
          await persistAndEmitRun(run);
          await options?.onProgress?.(run);

          const maxAttempts = 1 + Math.max(0, task.maxRetries);
          let succeeded = false;

          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            if (ac.signal.aborted) {
              task.status = "cancelled";
              task.error = "Run cancelled or interrupted.";
              return;
            }
            try {
              const prompt = buildTaskPrompt(run, task, run.tasks, botsById);
              const res = await invokeTask({
                bot: assignedBot,
                prompt,
                complexity: task.complexity,
                conversationId: run.conversationId,
                runId: run.id,
                taskId: task.id,
                roomId: run.roomId,
                projectId,
                timeoutMs: task.timeoutMs || 120_000,
                abortSignal: ac.signal,
                taskHint: `${task.title}: ${task.description}`,
              });

              const toolsUsed = "toolsUsed" in res && Array.isArray(res.toolsUsed) ? res.toolsUsed : [];
              task.status = "completed";
              task.completedAt = new Date().toISOString();
              task.output = res.text;
              task.modelUsed = res.modelUsed;
              task.toolsUsed = toolsUsed;
              task.tokensUsed = (task.tokensUsed ?? 0) + res.tokensUsed;
              task.costUsd = (task.costUsd ?? 0) + (res.costUsd ?? 0);
              task.simulated = res.simulated;
              task.error = undefined;

              run.totalTokens += res.tokensUsed;
              run.totalCostUsd += res.costUsd ?? 0;
              if (res.simulated) run.simulated = true;

              const toolsNote = toolsUsed.length ? ` · tools: [${toolsUsed.join(", ")}]` : "";
              const isVerification = /\b(verif|audit|critique|risk|review)\b/i.test(task.title);

              addCollab(run, {
                taskId: task.id,
                fromBotId: assignedBot.id,
                toBotId: run.chiefBotId,
                kind: isVerification ? "verify" : "research_share",
                summary: `${assignedBot.name} completed "${task.title}" (${res.modelUsed}${toolsNote}${res.simulated ? ", mock" : ""}).`,
              });
              succeeded = true;
              break;
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (ac.signal.aborted) {
                task.status = "cancelled";
                task.error = msg;
                return;
              }
              const timedOut = /timed out/i.test(msg);
              if (attempt < maxAttempts) {
                task.retryCount += 1;
                addCollab(run, {
                  taskId: task.id,
                  fromBotId: assignedBot.id,
                  kind: "recovery",
                  summary: `Attempt ${attempt} failed (${msg}). Retrying task "${task.title}"...`,
                });
                await persistAndEmitRun(run);
                await new Promise((r) => setTimeout(r, 800 * attempt));
              } else {
                task.status = timedOut ? "timed_out" : "failed";
                task.completedAt = new Date().toISOString();
                task.error = msg;
                addCollab(run, {
                  taskId: task.id,
                  fromBotId: assignedBot.id,
                  toBotId: run.chiefBotId,
                  kind: "recovery",
                  summary: `Task "${task.title}" ${timedOut ? "timed out" : "failed"} after ${attempt} attempt(s): ${msg}`,
                });
              }
            }
          }

          if (succeeded) {
            await persistAndEmitRun(run);
            await options?.onProgress?.(run);
          } else {
            await persistAndEmitRun(run);
            await options?.onProgress?.(run);
          }
        }),
      );
    }

    if (ac.signal.aborted && (run.status as string) !== "interrupted") {
      run.status = "cancelled";
      for (const t of run.tasks) {
        if (t.status === "pending" || t.status === "running") {
          t.status = "cancelled";
          t.completedAt = new Date().toISOString();
        }
      }
      run.completedAt = new Date().toISOString();
      await persistAndEmitRun(run);
    }
    return run;
  } finally {
    if (activeRuns.get(run.id) === ac) activeRuns.delete(run.id);
  }
}

export async function cancelWorkflowRun(runId: string): Promise<WorkflowRun> {
  const ac = activeRuns.get(runId);
  if (ac) ac.abort();
  const run = await getWorkflowRun(runId);
  if (!run) throw new Error("Workflow run not found.");
  run.status = "cancelled";
  run.completedAt = new Date().toISOString();
  for (const t of run.tasks) {
    if (t.status === "pending" || t.status === "running" || t.status === "awaiting_approval") {
      t.status = "cancelled";
      t.completedAt = new Date().toISOString();
    }
  }
  await persistAndEmitRun(run);
  return run;
}

export function abortRunForInterruption(runId: string): void {
  const ac = activeRuns.get(runId);
  if (ac) ac.abort();
}

/** Retry a failed or timed-out task (and unblock its dependents), then resume the DAG. */
export async function retryRunTask(runId: string, taskId: string): Promise<WorkflowRun> {
  const run = await getWorkflowRun(runId);
  if (!run) throw new Error("Workflow run not found.");
  const target = run.tasks.find((t) => t.id === taskId);
  if (!target) throw new Error("Task not found.");

  target.status = "pending";
  target.error = undefined;
  target.retryCount += 1;
  for (const t of run.tasks) {
    if (t.status === "blocked") {
      t.status = "pending";
      t.error = undefined;
    }
  }
  run.status = "running";
  addCollab(run, {
    taskId: target.id,
    fromBotId: run.chiefBotId,
    toBotId: target.assignedBotId,
    kind: "recovery",
    summary: `Manual retry triggered for "${target.title}".`,
  });
  await persistAndEmitRun(run);
  return runDagTasks(run);
}

/** Recover runs that were interrupted mid-flight when the server restarted. */
export async function recoverInterruptedRunsOnBoot(): Promise<void> {
  const runs = await listWorkflowRuns(40);
  for (const run of runs) {
    if (["planning", "running", "consolidating", "awaiting_approval"].includes(run.status)) {
      let touched = false;
      for (const task of run.tasks) {
        if (task.status === "running" || task.status === "awaiting_approval") {
          task.status = "pending";
          touched = true;
        }
      }
      run.status = "interrupted";
      if (touched || !run.completedAt) {
        addCollab(run, {
          fromBotId: run.chiefBotId,
          kind: "recovery",
          summary: "Detected server restart during active execution. Ready to resume from last completed checkpoint.",
        });
        await saveWorkflowRun(run);
      }
    }
  }
}

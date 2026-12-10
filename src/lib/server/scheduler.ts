// Scheduled AI Workflows Engine (Module I):
// Supports interval presets ('15m', 'hourly', 'daily', 'weekly') and 5-field cron,
// manual Run Now, pause/resume, persisted execution history, and failure reporting.
import { randomUUID } from "node:crypto";
import type { ScheduledWorkflow, ScheduleRun } from "@/lib/shared/types";
import {
  deleteScheduleRow,
  getBot,
  getRoom,
  getSchedule,
  listScheduleRuns,
  listSchedules,
  saveSchedule,
  saveScheduleRun,
} from "./db";
import { publish } from "./bus";
import { orchestrateRoomGoal } from "./orchestrator";
import { executeTaskWithAgent } from "./runtime";

const g = globalThis as unknown as {
  __opencrewbotSchedulerTimer?: ReturnType<typeof setInterval>;
  __opencrewbotSchedulerRunning?: Set<string>;
};

const runningIds = (g.__opencrewbotSchedulerRunning ??= new Set());

function intervalMsFromSchedule(expr: string): number | null {
  const s = expr.trim().toLowerCase();
  if (s === "1m" || s === "every 1m") return 60_000;
  if (s === "5m" || s === "every 5m") return 5 * 60_000;
  if (s === "15m" || s === "every 15m") return 15 * 60_000;
  if (s === "hourly" || s === "1h" || s === "0 * * * *") return 60 * 60_000;
  if (s === "daily" || s === "24h" || s === "0 9 * * *") return 24 * 60 * 60_000;
  if (s === "weekly" || s === "7d") return 7 * 24 * 60 * 60_000;
  return null;
}

function matchesCronField(field: string, value: number): boolean {
  if (field === "*") return true;
  for (const part of field.split(",")) {
    if (part.startsWith("*/")) {
      const step = Number(part.slice(2));
      if (step > 0 && value % step === 0) return true;
    } else if (part.includes("-")) {
      const [a, b] = part.split("-").map(Number);
      if (!Number.isNaN(a) && !Number.isNaN(b) && value >= a && value <= b) return true;
    } else if (Number(part) === value) {
      return true;
    }
  }
  return false;
}

export function computeNextRunAt(expr: string, from = new Date()): string {
  const interval = intervalMsFromSchedule(expr);
  if (interval !== null) {
    return new Date(from.getTime() + interval).toISOString();
  }
  const fields = expr.trim().split(/\s+/);
  if (fields.length === 5) {
    const [m, h, dom, mon, dow] = fields;
    const probe = new Date(from.getTime() + 60_000);
    probe.setSeconds(0, 0);
    for (let i = 0; i < 60 * 24 * 7; i++) {
      if (
        matchesCronField(m, probe.getMinutes()) &&
        matchesCronField(h, probe.getHours()) &&
        matchesCronField(dom, probe.getDate()) &&
        matchesCronField(mon, probe.getMonth() + 1) &&
        matchesCronField(dow, probe.getDay())
      ) {
        return probe.toISOString();
      }
      probe.setMinutes(probe.getMinutes() + 1);
    }
  }
  return new Date(from.getTime() + 60 * 60_000).toISOString();
}

export async function createScheduledWorkflow(input: {
  name: string;
  description?: string;
  targetConversationId: string;
  prompt: string;
  schedule: string;
  enabled?: boolean;
}): Promise<ScheduledWorkflow> {
  const now = new Date();
  const item: ScheduledWorkflow = {
    id: randomUUID().slice(0, 10),
    name: input.name.trim(),
    description: (input.description ?? "").trim(),
    targetConversationId: input.targetConversationId,
    prompt: input.prompt.trim(),
    schedule: input.schedule.trim() || "daily",
    enabled: input.enabled ?? true,
    nextRunAt: computeNextRunAt(input.schedule || "daily", now),
    failureCount: 0,
    createdAt: now.toISOString(),
  };
  await saveSchedule(item);
  publish({ type: "schedule-updated", schedule: item });
  return item;
}

export async function setScheduleEnabled(id: string, enabled: boolean): Promise<ScheduledWorkflow> {
  const item = await getSchedule(id);
  if (!item) throw new Error("Schedule not found.");
  item.enabled = enabled;
  if (enabled) item.nextRunAt = computeNextRunAt(item.schedule);
  await saveSchedule(item);
  publish({ type: "schedule-updated", schedule: item });
  return item;
}

export async function removeSchedule(id: string): Promise<void> {
  await deleteScheduleRow(id);
}

export async function executeScheduledWorkflow(id: string): Promise<ScheduleRun> {
  const item = await getSchedule(id);
  if (!item) throw new Error("Schedule not found.");
  if (runningIds.has(id)) throw new Error("This workflow is already running.");

  runningIds.add(id);
  const runRecord: ScheduleRun = {
    id: randomUUID().slice(0, 10),
    scheduleId: item.id,
    status: "running",
    startedAt: new Date().toISOString(),
  };
  item.lastStatus = "running";
  item.lastRunAt = runRecord.startedAt;
  item.nextRunAt = computeNextRunAt(item.schedule);
  await Promise.all([saveScheduleRun(runRecord), saveSchedule(item)]);
  publish({ type: "schedule-updated", schedule: item });

  try {
    const [kind, targetId] = item.targetConversationId.split(":");
    if (kind === "room" && targetId) {
      const room = await getRoom(targetId);
      if (!room) throw new Error("Target room no longer exists.");
      const wfRun = await orchestrateRoomGoal(room, `[Scheduled Workflow: ${item.name}]\n${item.prompt}`, {
        conversationId: item.targetConversationId,
      });
      runRecord.workflowRunId = wfRun.id;
      runRecord.simulated = wfRun.simulated;
      if (wfRun.status === "failed") throw new Error(wfRun.error || "Orchestrated workflow failed.");
      runRecord.outputPreview = (wfRun.finalOutput || wfRun.summary || "Completed").slice(0, 1800);
    } else if (kind === "dm" && targetId) {
      const bot = await getBot(targetId);
      if (!bot) throw new Error("Target agent no longer exists.");
      const res = await executeTaskWithAgent({
        bot,
        prompt: `[Scheduled Workflow: ${item.name}]\n${item.prompt}`,
        complexity: "balanced",
        conversationId: item.targetConversationId,
        timeoutMs: 120_000,
      });
      runRecord.simulated = res.simulated;
      runRecord.outputPreview = res.text.slice(0, 1800);
    } else {
      throw new Error(`Invalid target conversation "${item.targetConversationId}".`);
    }

    runRecord.status = "completed";
    runRecord.completedAt = new Date().toISOString();
    item.lastStatus = "completed";
    item.lastError = undefined;
    await Promise.all([saveScheduleRun(runRecord), saveSchedule(item)]);
    publish({ type: "schedule-updated", schedule: item });
    return runRecord;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    runRecord.status = "failed";
    runRecord.completedAt = new Date().toISOString();
    runRecord.error = msg;
    item.lastStatus = "failed";
    item.lastError = msg;
    item.failureCount += 1;
    await Promise.all([saveScheduleRun(runRecord), saveSchedule(item)]);
    publish({ type: "schedule-updated", schedule: item });
    return runRecord;
  } finally {
    runningIds.delete(id);
  }
}

export async function listSchedulesAndRuns() {
  const [schedules, runs] = await Promise.all([listSchedules(), listScheduleRuns(undefined, 80)]);
  return { schedules, runs };
}

export function ensureSchedulerStarted(): void {
  if (g.__opencrewbotSchedulerTimer) return;
  g.__opencrewbotSchedulerTimer = setInterval(() => {
    void (async () => {
      const schedules = await listSchedules().catch(() => []);
      const now = Date.now();
      for (const s of schedules) {
        if (!s.enabled || runningIds.has(s.id)) continue;
        if (s.nextRunAt && new Date(s.nextRunAt).getTime() <= now) {
          void executeScheduledWorkflow(s.id).catch(() => {});
        }
      }
    })();
  }, 20_000);
}

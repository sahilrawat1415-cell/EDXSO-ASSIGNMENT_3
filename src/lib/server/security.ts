// Human Approval, 3-Level Policy Enforcement & Append-Only Hash-Chained Audit Log (Module G).
// Three permission levels:
// - ask:        Every external or sensitive action requires human approval.
// - controlled: Pre-approved actions execute within defined limits; anything
//               outside limits (or destructive) pauses for approval or blocks.
// - full:       Agents execute permitted actions autonomously.
// Guarantee: REJECTED ACTIONS NEVER EXECUTE.
import { createHash, randomUUID } from "node:crypto";
import type { ApprovalMode, ApprovalRequest, AuditLogEntry, Bot, ControlledPolicy, ConversationId, RiskLevel } from "@/lib/shared/types";
import { getApprovalRequest, listApprovalRequests, listAuditLogs, listAuditLogsChronological, saveApprovalRequest, saveAuditLog } from "./db";
import { publish } from "./bus";
import { redactSecrets } from "./memory-files";

interface PendingGate {
  resolve: (decision: { approved: boolean; cancelled?: boolean; note?: string }) => void;
}

const g = globalThis as unknown as {
  __opencrewbotApprovalGates?: Map<string, PendingGate>;
  __opencrewbotRunCallCounts?: Map<string, number>;
  __opencrewbotAuditQueue?: Promise<AuditLogEntry>;
  __opencrewbotApprovalCallbacks?: Map<string, (approved: boolean) => Promise<void> | void>;
};

const gates = (g.__opencrewbotApprovalGates ??= new Map());
const runCallCounts = (g.__opencrewbotRunCallCounts ??= new Map());
const approvalCallbacks = (g.__opencrewbotApprovalCallbacks ??= new Map());

export const DEFAULT_CONTROLLED_POLICY: ControlledPolicy = {
  allowedTools: ["github_inspect_repo", "github_read_file", "github_list_issues", "notion_search", "notion_read_page", "email_draft"],
  maxExternalCallsPerRun: 5,
  allowedDomains: [],
  allowedRepos: [],
  blockDestructive: true,
};

const DESTRUCTIVE_OR_EXTERNAL_WRITE_TOOLS = new Set([
  "github_create_issue",
  "slack_send_message",
  "notion_create_page",
  "email_send",
  "mcp_stdio_register",
]);

export function classifyToolRisk(toolName: string): { isExternalOrSensitive: boolean; risk: RiskLevel } {
  if (DESTRUCTIVE_OR_EXTERNAL_WRITE_TOOLS.has(toolName)) return { isExternalOrSensitive: true, risk: "high" };
  if (toolName.startsWith("browser_") && !/snapshot|screenshot|scroll|wait|tabs|close|get_|read|extract|console/.test(toolName)) {
    return { isExternalOrSensitive: true, risk: "medium" };
  }
  if (toolName.startsWith("COMPOSIO_") && !/SEARCH_TOOLS|GET_TOOL_SCHEMAS|MANAGE_CONNECTIONS/.test(toolName)) {
    return { isExternalOrSensitive: true, risk: "high" };
  }
  if (toolName.startsWith("mcp_")) {
    const action = toolName.split("_").slice(2).join("_");
    const isRead = /^(get|list|search|read|fetch|find|view|show|describe|lookup|query)(_|$)/.test(action);
    return { isExternalOrSensitive: !isRead, risk: isRead ? "low" : "medium" };
  }
  if (["github_inspect_repo", "github_read_file", "github_list_issues", "notion_search", "notion_read_page", "slack_list_channels"].includes(toolName)) {
    return { isExternalOrSensitive: false, risk: "low" };
  }
  return { isExternalOrSensitive: false, risk: "low" };
}

function computeEntryHash(prevHash: string, entry: Omit<AuditLogEntry, "prevHash" | "entryHash">): string {
  const payload = [
    prevHash,
    entry.id,
    entry.timestamp,
    entry.botId,
    entry.toolName,
    entry.action,
    entry.approvalMode,
    entry.decision,
    String(entry.executed),
    entry.detail,
  ].join("|");
  return createHash("sha256").update(payload).digest("hex");
}

/** Append an audit log entry chained via SHA-256 to the preceding entry. */
export function logAudit(entry: Omit<AuditLogEntry, "id" | "timestamp" | "prevHash" | "entryHash">): Promise<AuditLogEntry> {
  const prevQueue = g.__opencrewbotAuditQueue ?? Promise.resolve(undefined as unknown as AuditLogEntry);
  const next = prevQueue
    .catch(() => undefined)
    .then(async () => {
      const recent = await listAuditLogs(1);
      const prevHash = recent[0]?.entryHash ?? "GENESIS";
      const base: Omit<AuditLogEntry, "prevHash" | "entryHash"> = {
        id: randomUUID().slice(0, 12),
        timestamp: new Date().toISOString(),
        ...entry,
        detail: redactSecrets(entry.detail),
      };
      const full: AuditLogEntry = {
        ...base,
        prevHash,
        entryHash: computeEntryHash(prevHash, base),
      };
      await saveAuditLog(full);
      publish({ type: "audit-logged", entry: full });
      return full;
    });
  g.__opencrewbotAuditQueue = next;
  return next;
}

/** Verify integrity of the append-only SHA-256 audit log chain. */
export async function verifyAuditChain(): Promise<{ valid: boolean; count: number; brokenAtId?: string }> {
  const rows = await listAuditLogsChronological(1000);
  let expectedPrev = "GENESIS";
  for (const row of rows) {
    if (row.prevHash !== expectedPrev) {
      return { valid: false, count: rows.length, brokenAtId: row.id };
    }
    const recomputed = computeEntryHash(expectedPrev, {
      id: row.id,
      timestamp: row.timestamp,
      botId: row.botId,
      runId: row.runId,
      taskId: row.taskId,
      toolName: row.toolName,
      action: row.action,
      approvalMode: row.approvalMode,
      decision: row.decision,
      executed: row.executed,
      detail: row.detail,
      simulated: row.simulated,
    });
    if (row.entryHash !== recomputed) {
      return { valid: false, count: rows.length, brokenAtId: row.id };
    }
    expectedPrev = row.entryHash;
  }
  return { valid: true, count: rows.length };
}

export interface PolicyEvaluation {
  decision: "allow" | "ask" | "deny";
  reason: string;
  risk: RiskLevel;
}

export function evaluateActionPolicy(
  bot: Bot,
  toolName: string,
  args: Record<string, unknown>,
  runKey = "default",
): PolicyEvaluation {
  const { isExternalOrSensitive, risk } = classifyToolRisk(toolName);
  const mode: ApprovalMode = bot.approval ?? "ask";

  if (!isExternalOrSensitive) {
    return { decision: "allow", reason: "Read-only or local workspace tool.", risk };
  }

  if (mode === "full") {
    return { decision: "allow", reason: "Bot has Full Access permission.", risk };
  }

  if (mode === "ask") {
    return { decision: "ask", reason: "Ask First mode: external or sensitive actions require explicit approval.", risk };
  }

  const policy = bot.controlledPolicy ?? DEFAULT_CONTROLLED_POLICY;
  const count = (runCallCounts.get(runKey) ?? 0) + 1;

  if (policy.blockDestructive && DESTRUCTIVE_OR_EXTERNAL_WRITE_TOOLS.has(toolName)) {
    return {
      decision: "ask",
      reason: `Controlled Access: ${toolName} is an external write/send action and requires approval.`,
      risk,
    };
  }

  if (count > policy.maxExternalCallsPerRun) {
    return {
      decision: "ask",
      reason: `Controlled Access quota exceeded (${count}/${policy.maxExternalCallsPerRun} calls); escalating for approval.`,
      risk,
    };
  }

  if (policy.allowedRepos.length > 0 && typeof args.repo === "string") {
    const ok = policy.allowedRepos.some((r) => r.toLowerCase() === String(args.repo).toLowerCase());
    if (!ok) {
      return {
        decision: "ask",
        reason: `Controlled Access: repo "${args.repo}" is outside allowedRepos (${policy.allowedRepos.join(", ")}).`,
        risk: "high",
      };
    }
  }

  if (policy.allowedDomains.length > 0 && typeof args.url === "string") {
    try {
      const host = new URL(String(args.url)).host.toLowerCase();
      const ok = policy.allowedDomains.some((d) => host === d.toLowerCase() || host.endsWith(`.${d.toLowerCase()}`));
      if (!ok) {
        return {
          decision: "ask",
          reason: `Controlled Access: domain "${host}" is outside allowedDomains.`,
          risk: "high",
        };
      }
    } catch {
      return { decision: "ask", reason: "Controlled Access: invalid target URL requires approval.", risk: "high" };
    }
  }

  const isToolAllowed =
    policy.allowedTools.length === 0 ||
    policy.allowedTools.some((pattern) => toolName === pattern || toolName.startsWith(pattern));

  if (!isToolAllowed) {
    return {
      decision: "ask",
      reason: `Controlled Access: ${toolName} is not in the bot's pre-approved tool allowlist.`,
      risk,
    };
  }

  runCallCounts.set(runKey, count);
  return {
    decision: "allow",
    reason: `Controlled Access: permitted within limits (${count}/${policy.maxExternalCallsPerRun}).`,
    risk,
  };
}

export interface GatedExecutionInput<T> {
  bot: Bot;
  conversationId?: ConversationId;
  runId?: string;
  taskId?: string;
  toolCallId?: string;
  toolName: string;
  actionTitle: string;
  preview: string;
  target?: string;
  args: Record<string, unknown>;
  simulated?: boolean;
  execute: () => Promise<T>;
}

export type GatedExecutionResult<T> =
  | { executed: true; status: "executed"; result: T; approvalId?: string }
  | { executed: false; status: "rejected" | "blocked" | "cancelled"; reason: string; approvalId: string };

/** Create an asynchronous human approval request (used for stdio MCP registration etc.). */
export async function queueApprovalRequest(params: {
  botId: string;
  toolName: string;
  actionTitle: string;
  preview: string;
  target?: string;
  args: Record<string, unknown>;
  risk?: RiskLevel;
  policyReason: string;
  onResolved?: (approved: boolean) => Promise<void> | void;
}): Promise<ApprovalRequest> {
  const approvalId = randomUUID().slice(0, 12);
  const req: ApprovalRequest = {
    id: approvalId,
    botId: params.botId,
    toolName: params.toolName,
    actionTitle: params.actionTitle,
    preview: redactSecrets(params.preview),
    argsJson: redactSecrets(JSON.stringify(params.args, null, 2)),
    target: params.target,
    risk: params.risk ?? "high",
    policyReason: params.policyReason,
    status: "pending",
    createdAt: new Date().toISOString(),
  };
  if (params.onResolved) approvalCallbacks.set(approvalId, params.onResolved);
  await saveApprovalRequest(req);
  publish({ type: "approval-updated", approval: req });
  await logAudit({
    botId: params.botId,
    toolName: params.toolName,
    action: params.actionTitle,
    approvalMode: "ask",
    decision: "approval_requested",
    executed: false,
    detail: `Pending human approval (${approvalId}): ${params.preview}`,
  });
  return req;
}

/** Gate any sensitive/external action through Ask First / Controlled Access / Full Access + Audit Log. */
export async function gateExternalAction<T>(input: GatedExecutionInput<T>): Promise<GatedExecutionResult<T>> {
  const runKey = input.runId ?? input.conversationId ?? `bot:${input.bot.id}`;
  const evalResult = evaluateActionPolicy(input.bot, input.toolName, input.args, runKey);

  if (evalResult.decision === "deny") {
    const id = randomUUID().slice(0, 12);
    await logAudit({
      botId: input.bot.id,
      runId: input.runId,
      taskId: input.taskId,
      toolName: input.toolName,
      action: input.actionTitle,
      approvalMode: input.bot.approval,
      decision: "blocked",
      executed: false,
      detail: evalResult.reason,
      simulated: input.simulated,
    });
    return { executed: false, status: "blocked", reason: evalResult.reason, approvalId: id };
  }

  if (evalResult.decision === "allow") {
    await logAudit({
      botId: input.bot.id,
      runId: input.runId,
      taskId: input.taskId,
      toolName: input.toolName,
      action: input.actionTitle,
      approvalMode: input.bot.approval,
      decision: input.bot.approval === "controlled" ? "controlled_allowed" : "auto_allowed",
      executed: false,
      detail: `${evalResult.reason} Preview: ${input.preview}`,
      simulated: input.simulated,
    });
    try {
      const result = await input.execute();
      await logAudit({
        botId: input.bot.id,
        runId: input.runId,
        taskId: input.taskId,
        toolName: input.toolName,
        action: input.actionTitle,
        approvalMode: input.bot.approval,
        decision: "executed",
        executed: true,
        detail: `Completed: ${input.preview}`,
        simulated: input.simulated,
      });
      return { executed: true, status: "executed", result };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      await logAudit({
        botId: input.bot.id,
        runId: input.runId,
        taskId: input.taskId,
        toolName: input.toolName,
        action: input.actionTitle,
        approvalMode: input.bot.approval,
        decision: "failed",
        executed: false,
        detail: `Execution failed: ${msg}`,
        simulated: input.simulated,
      });
      throw error;
    }
  }

  const approvalId = randomUUID().slice(0, 12);
  const req: ApprovalRequest = {
    id: approvalId,
    conversationId: input.conversationId,
    runId: input.runId,
    taskId: input.taskId,
    botId: input.bot.id,
    toolCallId: input.toolCallId,
    toolName: input.toolName,
    actionTitle: input.actionTitle,
    preview: redactSecrets(input.preview),
    argsJson: redactSecrets(JSON.stringify(input.args, null, 2)),
    target: input.target,
    risk: evalResult.risk,
    policyReason: evalResult.reason,
    status: "pending",
    createdAt: new Date().toISOString(),
  };

  await saveApprovalRequest(req);
  publish({ type: "approval-updated", approval: req });
  await logAudit({
    botId: input.bot.id,
    runId: input.runId,
    taskId: input.taskId,
    toolName: input.toolName,
    action: input.actionTitle,
    approvalMode: input.bot.approval,
    decision: "approval_requested",
    executed: false,
    detail: `Pending human approval (${approvalId}): ${input.preview}`,
    simulated: input.simulated,
  });

  const decision = await new Promise<{ approved: boolean; cancelled?: boolean; note?: string }>((resolve) => {
    gates.set(approvalId, { resolve });
  });

  if (decision.cancelled) {
    return {
      executed: false,
      status: "cancelled",
      reason: decision.note || "Approval request cancelled before execution.",
      approvalId,
    };
  }

  if (!decision.approved) {
    return {
      executed: false,
      status: "rejected",
      reason: decision.note || `Human rejected action "${input.actionTitle}". Action did NOT execute.`,
      approvalId,
    };
  }

  try {
    const result = await input.execute();
    const updated = await getApprovalRequest(approvalId);
    if (updated) {
      updated.status = "executed";
      await saveApprovalRequest(updated);
      publish({ type: "approval-updated", approval: updated });
    }
    await logAudit({
      botId: input.bot.id,
      runId: input.runId,
      taskId: input.taskId,
      toolName: input.toolName,
      action: input.actionTitle,
      approvalMode: input.bot.approval,
      decision: "executed",
      executed: true,
      detail: `Approved (${approvalId}) and executed: ${input.preview}`,
      simulated: input.simulated,
    });
    return { executed: true, status: "executed", result, approvalId };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    await logAudit({
      botId: input.bot.id,
      runId: input.runId,
      taskId: input.taskId,
      toolName: input.toolName,
      action: input.actionTitle,
      approvalMode: input.bot.approval,
      decision: "failed",
      executed: false,
      detail: `Approved (${approvalId}) but execution errored: ${msg}`,
      simulated: input.simulated,
    });
    throw error;
  }
}

export async function resolveApprovalRequest(
  approvalId: string,
  approve: boolean,
  note?: string,
  cancelled = false,
): Promise<ApprovalRequest> {
  const req = await getApprovalRequest(approvalId);
  if (!req) throw new Error("Approval request not found.");
  if (req.status !== "pending") return req;

  req.status = cancelled ? "cancelled" : approve ? "approved" : "rejected";
  req.resolvedAt = new Date().toISOString();
  req.resolvedBy = "owner";
  if (note) req.decisionNote = note;

  await saveApprovalRequest(req);
  publish({ type: "approval-updated", approval: req });

  await logAudit({
    botId: req.botId,
    runId: req.runId,
    taskId: req.taskId,
    toolName: req.toolName,
    action: req.actionTitle,
    approvalMode: "ask",
    decision: cancelled ? "cancelled" : approve ? "approved" : "rejected",
    executed: false,
    detail: cancelled
      ? `Cancelled approval (${approvalId})${note ? `: ${note}` : ""}`
      : approve
        ? `Approved (${approvalId})${note ? `: ${note}` : ""}`
        : `REJECTED (${approvalId}) — blocked from executing.${note ? ` Reason: ${note}` : ""}`,
  });

  const cb = approvalCallbacks.get(approvalId);
  if (cb) {
    approvalCallbacks.delete(approvalId);
    await cb(!cancelled && approve);
  }

  const gate = gates.get(approvalId);
  if (gate) {
    gates.delete(approvalId);
    gate.resolve({ approved: !cancelled && approve, cancelled, note });
  }
  return req;
}

export async function cancelPendingApprovalsForConversation(conversationId: string): Promise<void> {
  const pending = await listApprovalRequests("pending", 100);
  for (const p of pending) {
    if (p.conversationId === conversationId) {
      await resolveApprovalRequest(p.id, false, "Conversation stopped by user", true).catch(() => {});
    }
  }
}

export async function getApprovalCentreData() {
  const [requests, auditLogs, chain] = await Promise.all([listApprovalRequests(undefined, 100), listAuditLogs(150), verifyAuditChain()]);
  return { requests, auditLogs, chain };
}

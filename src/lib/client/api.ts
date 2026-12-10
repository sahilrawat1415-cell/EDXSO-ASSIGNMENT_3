import type {
  AppStatus,
  ApprovalRequest,
  AuditLogEntry,
  Bot,
  BotInput,
  ChatMessage,
  ComposioApp,
  ConnectionsState,
  ConversationId,
  ConversationSummary,
  McpServer,
  MemoryProvenanceEntry,
  MemoryScope,
  ModelOption,
  Room,
  RoomInput,
  ScheduleRun,
  ScheduledWorkflow,
  SkillDefinition,
  TaskRoutingConfig,
  WorkflowRun,
} from "@/lib/shared/types";

async function call<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: init?.json !== undefined ? { "Content-Type": "application/json" } : init?.headers,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const conv = (id: ConversationId) => `/api/conversations/${encodeURIComponent(id)}`;

export interface Bootstrap {
  status: AppStatus;
  bots: Bot[];
  rooms: Room[];
  conversations: ConversationSummary[];
  models: ModelOption[];
  liveViews: Record<string, string>;
  skills: SkillDefinition[];
  runs: WorkflowRun[];
  approvals: ApprovalRequest[];
  auditLogs: AuditLogEntry[];
  schedules: ScheduledWorkflow[];
  scheduleRuns: ScheduleRun[];
  routing: TaskRoutingConfig;
}

export const api = {
  bootstrap: () => call<Bootstrap>("/api/bootstrap"),
  models: (refresh = false) => call<{ models: ModelOption[] }>(`/api/models${refresh ? "?refresh=1" : ""}`),
  createBot: (input: BotInput) => call<{ bot: Bot }>("/api/bots", { method: "POST", json: input }),
  generateBot: (prompt: string, createImmediately = true, modelOverride?: string) =>
    call<{ draft: BotInput; initialMemory: string; bot?: Bot; simulated: boolean }>("/api/bots/generate", {
      method: "POST",
      json: { prompt, createImmediately, modelOverride },
    }),
  updateBot: (id: string, patch: Partial<BotInput>) => call<{ bot: Bot }>(`/api/bots/${id}`, { method: "PATCH", json: patch }),
  deleteBot: (id: string) => call(`/api/bots/${id}`, { method: "DELETE" }),
  getMemory: (id: string) => call<{ content: string; path: string; limit: { lines: number; bytes: number } }>(`/api/bots/${id}/memory`),
  saveMemory: (id: string, content: string) => call<{ content: string }>(`/api/bots/${id}/memory`, { method: "PUT", json: { content } }),
  memoryOverview: () =>
    call<{ scopes: Array<{ scope: MemoryScope; label: string; kind: "agent" | "room" | "project" }>; provenance: MemoryProvenanceEntry[] }>(
      "/api/memory",
    ),
  getScopedMemory: (scope: MemoryScope) =>
    call<{ scope: MemoryScope; content: string; path: string; limit: { lines: number; bytes: number }; provenance: MemoryProvenanceEntry[] }>(
      `/api/memory?scope=${encodeURIComponent(scope)}`,
    ),
  saveScopedMemory: (scope: MemoryScope, content: string, why?: string) =>
    call<{ scope: MemoryScope; content: string; provenance: MemoryProvenanceEntry[] }>("/api/memory", {
      method: "PUT",
      json: { scope, content, why },
    }),
  createRoom: (input: RoomInput) => call<{ room: Room }>("/api/rooms", { method: "POST", json: input }),
  updateRoom: (id: string, patch: Partial<RoomInput>) => call<{ room: Room }>(`/api/rooms/${id}`, { method: "PATCH", json: patch }),
  deleteRoom: (id: string) => call(`/api/rooms/${id}`, { method: "DELETE" }),
  messages: (id: ConversationId) => call<{ messages: ChatMessage[]; running: string[] }>(`${conv(id)}/messages`),
  send: (id: ConversationId, text: string) => call<{ message: ChatMessage }>(`${conv(id)}/messages`, { method: "POST", json: { text } }),
  approve: (id: ConversationId, botId: string, toolCallId: string, approve: boolean) =>
    call(`${conv(id)}/approval`, { method: "POST", json: { botId, toolCallId, approve } }),
  answer: (id: ConversationId, botId: string, toolCallId: string, answer: string) =>
    call(`${conv(id)}/answer`, { method: "POST", json: { botId, toolCallId, answer } }),
  stop: (id: ConversationId) => call(`${conv(id)}/stop`, { method: "POST" }),
  clear: (id: ConversationId) => call(`${conv(id)}/clear`, { method: "POST" }),
  read: (id: ConversationId) => call(`${conv(id)}/read`, { method: "POST" }),
  connections: () => call<ConnectionsState>("/api/connections"),
  searchApps: (q: string) => call<{ apps: ComposioApp[] }>(`/api/connections/composio/search?q=${encodeURIComponent(q)}`),
  connectApp: (slug: string) => call<{ redirectUrl: string }>("/api/connections/composio/connect", { method: "POST", json: { slug } }),
  disconnectApp: (slug: string) => call("/api/connections/composio/disconnect", { method: "POST", json: { slug } }),
  connectionsChanged: () => call("/api/connections/changed", { method: "POST" }),
  addMcpServer: (input: { name: string; transport?: "http" | "stdio"; url?: string; command?: string; args?: string[]; token?: string; headers?: Record<string, string> }) =>
    call<{ server: McpServer; approvalId?: string; approvalRequired?: boolean }>("/api/connections/mcp", { method: "POST", json: input }),
  removeMcpServer: (id: string) => call(`/api/connections/mcp/${id}`, { method: "DELETE" }),
  testMcpServer: (id: string) => call<{ tools: number }>(`/api/connections/mcp/${id}/test`, { method: "POST" }),
  skills: () => call<{ skills: SkillDefinition[] }>("/api/skills"),
  saveSkill: (skill: Omit<SkillDefinition, "updatedAt">) => call<{ skill: SkillDefinition }>("/api/skills", { method: "POST", json: skill }),
  deleteSkill: (id: string) => call(`/api/skills?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
  runs: () => call<{ runs: WorkflowRun[] }>("/api/runs"),
  startRun: (roomId: string | undefined, goal: string) => call<{ run: WorkflowRun }>("/api/runs", { method: "POST", json: { roomId, goal } }),
  runAction: (id: string, action: "cancel" | "retry" | "interrupt" | "resume", extra?: { taskId?: string; instruction?: string }) =>
    call<{ run: WorkflowRun }>(`/api/runs/${encodeURIComponent(id)}`, { method: "POST", json: { action, ...extra } }),
  approvals: () => call<{ requests: ApprovalRequest[]; auditLogs: AuditLogEntry[]; chain?: { valid: boolean; count: number; brokenAtId?: string } }>("/api/approvals"),
  decideApproval: (approvalId: string, decision: "approve" | "reject" | "cancel", note?: string) =>
    call<{ approval: ApprovalRequest }>("/api/approvals", { method: "POST", json: { approvalId, decision, note } }),
  schedules: () => call<{ schedules: ScheduledWorkflow[]; runs: ScheduleRun[] }>("/api/schedules"),
  createSchedule: (input: { name: string; description?: string; targetConversationId: string; prompt: string; schedule: string; enabled?: boolean }) =>
    call<{ schedule: ScheduledWorkflow }>("/api/schedules", { method: "POST", json: input }),
  toggleSchedule: (id: string, enabled: boolean) => call<{ schedule: ScheduledWorkflow }>("/api/schedules", { method: "PATCH", json: { id, enabled } }),
  runScheduleNow: (scheduleId: string) => call<{ run: ScheduleRun }>("/api/schedules", { method: "POST", json: { action: "run_now", scheduleId } }),
  deleteSchedule: (id: string) => call(`/api/schedules?id=${encodeURIComponent(id)}`, { method: "DELETE" }),
  getSettings: () => call<{ status: AppStatus; routing: TaskRoutingConfig; models: ModelOption[]; bots: Bot[] }>("/api/settings"),
  saveSettings: (payload: { secrets?: Record<string, string>; routing?: TaskRoutingConfig; applyBestModelToAll?: boolean }) =>
    call<{ status: AppStatus; routing: TaskRoutingConfig; models: ModelOption[]; bots: Bot[] }>("/api/settings", { method: "PUT", json: payload }),
  listFiles: () => call<{ files: Array<{ name: string; size: number; modifiedAt: string }> }>("/api/files"),
  analyzeFile: (filename: string) => call<{ analysis: unknown; files: Array<{ name: string; size: number; modifiedAt: string }> }>(`/api/files?analyze=${encodeURIComponent(filename)}`),
  uploadFile: async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/files", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Upload failed.");
    return data as { uploaded: string; bytes: number; files: Array<{ name: string; size: number; modifiedAt: string }> };
  },
};

// App storage: bots, rooms, transcript messages, DAG workflow runs,
// approvals, audit logs, schedules, skills, memory provenance, and usage ledger.
import { createClient, type Client } from "@libsql/client";
import { APP_DB_URL } from "./config";
import type {
  ApprovalRequest,
  AuditLogEntry,
  Bot,
  ChatMessage,
  ConversationId,
  MemoryProvenanceEntry,
  MemoryScope,
  Room,
  ScheduleRun,
  ScheduledWorkflow,
  SkillDefinition,
  WorkflowRun,
} from "@/lib/shared/types";

const g = globalThis as unknown as { __opencrewbotDb?: { url: string; schema?: number; client: Promise<Client> } };

/** Bump when a table or trigger is added so hot-reloaded servers apply schema migrations. */
const SCHEMA_VERSION = 4;

async function open(): Promise<Client> {
  const db = createClient({ url: APP_DB_URL });
  await db.batch(
    [
      "CREATE TABLE IF NOT EXISTS bots (id TEXT PRIMARY KEY, data TEXT NOT NULL)",
      "CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, data TEXT NOT NULL)",
      `CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages (conversation_id, created_at)",
      "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, data TEXT NOT NULL)",
      `CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        generation INTEGER NOT NULL DEFAULT 0,
        last_read_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS runs_by_created ON workflow_runs (created_at DESC)",
      `CREATE TABLE IF NOT EXISTS approval_requests (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS approvals_by_status ON approval_requests (status, created_at DESC)",
      `CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        data TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS audit_by_ts ON audit_logs (timestamp DESC)",
      `CREATE TRIGGER IF NOT EXISTS audit_logs_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END`,
      `CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END`,
      `CREATE TABLE IF NOT EXISTS schedules (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS schedule_runs (
        id TEXT PRIMARY KEY,
        schedule_id TEXT NOT NULL,
        started_at TEXT NOT NULL,
        data TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS schedule_runs_by_sched ON schedule_runs (schedule_id, started_at DESC)",
      `CREATE TABLE IF NOT EXISTS memory_provenance (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        when_ts TEXT NOT NULL,
        data TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS provenance_by_scope ON memory_provenance (scope, when_ts DESC)",
      "CREATE TABLE IF NOT EXISTS skills (id TEXT PRIMARY KEY, data TEXT NOT NULL)",
    ],
    "write",
  );
  return db;
}

export function db(): Promise<Client> {
  const cached = g.__opencrewbotDb;
  if (cached?.url === APP_DB_URL && cached.schema === SCHEMA_VERSION) return cached.client;
  const stale = cached && "client" in cached ? cached.client : (cached as unknown as Promise<Client> | undefined);
  void stale?.then((c) => c.close()).catch(() => {});
  const client = open();
  g.__opencrewbotDb = { url: APP_DB_URL, schema: SCHEMA_VERSION, client };
  return client;
}

// ── settings ────────────────────────────────────────────────────────────

export async function getSetting<T>(key: string): Promise<T | undefined> {
  const rows = await (await db()).execute({ sql: "SELECT data FROM settings WHERE key = ?", args: [key] });
  return rows.rows[0] ? (JSON.parse(String(rows.rows[0].data)) as T) : undefined;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await (await db()).execute({
    sql: "INSERT INTO settings (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data",
    args: [key, JSON.stringify(value)],
  });
}

// ── bots ────────────────────────────────────────────────────────────────

function normalizeBot(raw: Bot): Bot {
  return {
    ...raw,
    connections: raw.connections ?? [],
    skills: raw.skills ?? [],
    fallbackModels: raw.fallbackModels ?? [],
    approval: raw.approval ?? "ask",
    tools: {
      webSearch: Boolean(raw.tools?.webSearch),
      memory: raw.tools?.memory !== false,
      codeMode: Boolean(raw.tools?.codeMode),
      browser: Boolean(raw.tools?.browser),
      askUser: raw.tools?.askUser !== false,
      dataAnalysis: Boolean(raw.tools?.dataAnalysis),
      files: Boolean(raw.tools?.files),
    },
  };
}

export async function listBots(): Promise<Bot[]> {
  const rows = await (await db()).execute("SELECT data FROM bots");
  return rows.rows
    .map((r) => normalizeBot(JSON.parse(String(r.data)) as Bot))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getBot(id: string): Promise<Bot | null> {
  const rows = await (await db()).execute({ sql: "SELECT data FROM bots WHERE id = ?", args: [id] });
  return rows.rows[0] ? normalizeBot(JSON.parse(String(rows.rows[0].data)) as Bot) : null;
}

export async function saveBot(bot: Bot): Promise<void> {
  await (await db()).execute({
    sql: "INSERT INTO bots (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
    args: [bot.id, JSON.stringify(bot)],
  });
}

export async function deleteBotRow(id: string): Promise<void> {
  await (await db()).execute({ sql: "DELETE FROM bots WHERE id = ?", args: [id] });
}

// ── rooms ───────────────────────────────────────────────────────────────

function normalizeRoom(raw: Room): Room {
  return {
    ...raw,
    projectId: raw.projectId ?? raw.id,
    maxHandoffs: raw.maxHandoffs ?? 4,
  };
}

export async function listRooms(): Promise<Room[]> {
  const rows = await (await db()).execute("SELECT data FROM rooms");
  return rows.rows
    .map((r) => normalizeRoom(JSON.parse(String(r.data)) as Room))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getRoom(id: string): Promise<Room | null> {
  const rows = await (await db()).execute({ sql: "SELECT data FROM rooms WHERE id = ?", args: [id] });
  return rows.rows[0] ? normalizeRoom(JSON.parse(String(rows.rows[0].data)) as Room) : null;
}

export async function saveRoom(room: Room): Promise<void> {
  await (await db()).execute({
    sql: "INSERT INTO rooms (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
    args: [room.id, JSON.stringify(room)],
  });
}

export async function deleteRoomRow(id: string): Promise<void> {
  await (await db()).execute({ sql: "DELETE FROM rooms WHERE id = ?", args: [id] });
}

// ── messages ────────────────────────────────────────────────────────────

export async function saveMessage(message: ChatMessage): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO messages (id, conversation_id, created_at, data) VALUES (?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
    args: [message.id, message.conversationId, message.createdAt, JSON.stringify(message)],
  });
}

export async function listMessages(conversationId: ConversationId, limit = 200): Promise<ChatMessage[]> {
  const rows = await (await db()).execute({
    sql: `SELECT data FROM (
            SELECT data, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?
          ) ORDER BY created_at ASC`,
    args: [conversationId, limit],
  });
  return rows.rows.map((r) => JSON.parse(String(r.data)) as ChatMessage);
}

export async function clearMessages(conversationId: ConversationId): Promise<void> {
  await (await db()).execute({ sql: "DELETE FROM messages WHERE conversation_id = ?", args: [conversationId] });
}

export async function lastMessages(): Promise<Map<ConversationId, ChatMessage>> {
  const rows = await (await db()).execute(
    `SELECT m.data FROM messages m
     JOIN (SELECT conversation_id, MAX(created_at) AS latest FROM messages GROUP BY conversation_id) l
       ON m.conversation_id = l.conversation_id AND m.created_at = l.latest`,
  );
  const out = new Map<ConversationId, ChatMessage>();
  for (const r of rows.rows) {
    const m = JSON.parse(String(r.data)) as ChatMessage;
    out.set(m.conversationId, m);
  }
  return out;
}

export async function unreadCounts(): Promise<Map<ConversationId, number>> {
  const rows = await (await db()).execute(
    `SELECT m.conversation_id AS id, COUNT(*) AS n FROM messages m
     LEFT JOIN conversations c ON c.id = m.conversation_id
     WHERE m.created_at > COALESCE(c.last_read_at, '') AND m.data NOT LIKE '%"role":"user"%'
     GROUP BY m.conversation_id`,
  );
  return new Map(rows.rows.map((r) => [String(r.id), Number(r.n)]));
}

export async function markRead(conversationId: ConversationId): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO conversations (id, last_read_at) VALUES (?, ?)
          ON CONFLICT(id) DO UPDATE SET last_read_at = excluded.last_read_at`,
    args: [conversationId, new Date().toISOString()],
  });
}

export async function conversationGeneration(conversationId: ConversationId): Promise<number> {
  const rows = await (await db()).execute({
    sql: "SELECT generation FROM conversations WHERE id = ?",
    args: [conversationId],
  });
  return rows.rows[0] ? Number(rows.rows[0].generation) : 0;
}

export async function bumpGeneration(conversationId: ConversationId): Promise<number> {
  await (await db()).execute({
    sql: `INSERT INTO conversations (id, generation) VALUES (?, 1)
          ON CONFLICT(id) DO UPDATE SET generation = generation + 1`,
    args: [conversationId],
  });
  return conversationGeneration(conversationId);
}

// ── workflow runs & tasks (Module D) ────────────────────────────────────

export async function saveWorkflowRun(run: WorkflowRun): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO workflow_runs (id, conversation_id, created_at, data) VALUES (?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
    args: [run.id, run.conversationId, run.createdAt, JSON.stringify(run)],
  });
}

export async function getWorkflowRun(id: string): Promise<WorkflowRun | null> {
  const rows = await (await db()).execute({ sql: "SELECT data FROM workflow_runs WHERE id = ?", args: [id] });
  return rows.rows[0] ? (JSON.parse(String(rows.rows[0].data)) as WorkflowRun) : null;
}

export async function listWorkflowRuns(limit = 50): Promise<WorkflowRun[]> {
  const rows = await (await db()).execute({
    sql: "SELECT data FROM workflow_runs ORDER BY created_at DESC LIMIT ?",
    args: [limit],
  });
  return rows.rows.map((r) => JSON.parse(String(r.data)) as WorkflowRun);
}

// ── approval requests & audit logs (Module G) ───────────────────────────

export async function saveApprovalRequest(req: ApprovalRequest): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO approval_requests (id, status, created_at, data) VALUES (?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data`,
    args: [req.id, req.status, req.createdAt, JSON.stringify(req)],
  });
}

export async function getApprovalRequest(id: string): Promise<ApprovalRequest | null> {
  const rows = await (await db()).execute({ sql: "SELECT data FROM approval_requests WHERE id = ?", args: [id] });
  return rows.rows[0] ? (JSON.parse(String(rows.rows[0].data)) as ApprovalRequest) : null;
}

export async function listApprovalRequests(status?: string, limit = 100): Promise<ApprovalRequest[]> {
  const rows = status
    ? await (await db()).execute({
        sql: "SELECT data FROM approval_requests WHERE status = ? ORDER BY created_at DESC LIMIT ?",
        args: [status, limit],
      })
    : await (await db()).execute({
        sql: "SELECT data FROM approval_requests ORDER BY created_at DESC LIMIT ?",
        args: [limit],
      });
  return rows.rows.map((r) => JSON.parse(String(r.data)) as ApprovalRequest);
}

export async function saveAuditLog(entry: AuditLogEntry): Promise<void> {
  await (await db()).execute({
    sql: "INSERT INTO audit_logs (id, timestamp, bot_id, data) VALUES (?, ?, ?, ?)",
    args: [entry.id, entry.timestamp, entry.botId, JSON.stringify(entry)],
  });
}

export async function listAuditLogs(limit = 150): Promise<AuditLogEntry[]> {
  const rows = await (await db()).execute({
    sql: "SELECT data FROM audit_logs ORDER BY rowid DESC LIMIT ?",
    args: [limit],
  });
  return rows.rows.map((r) => JSON.parse(String(r.data)) as AuditLogEntry);
}

export async function listAuditLogsChronological(limit = 500): Promise<AuditLogEntry[]> {
  const rows = await (await db()).execute({
    sql: "SELECT data FROM audit_logs ORDER BY rowid ASC LIMIT ?",
    args: [limit],
  });
  return rows.rows.map((r) => JSON.parse(String(r.data)) as AuditLogEntry);
}

// ── schedules & schedule runs (Module I) ────────────────────────────────

export async function saveSchedule(schedule: ScheduledWorkflow): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO schedules (id, created_at, data) VALUES (?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
    args: [schedule.id, schedule.createdAt, JSON.stringify(schedule)],
  });
}

export async function getSchedule(id: string): Promise<ScheduledWorkflow | null> {
  const rows = await (await db()).execute({ sql: "SELECT data FROM schedules WHERE id = ?", args: [id] });
  return rows.rows[0] ? (JSON.parse(String(rows.rows[0].data)) as ScheduledWorkflow) : null;
}

export async function listSchedules(): Promise<ScheduledWorkflow[]> {
  const rows = await (await db()).execute("SELECT data FROM schedules ORDER BY created_at DESC");
  return rows.rows.map((r) => JSON.parse(String(r.data)) as ScheduledWorkflow);
}

export async function deleteScheduleRow(id: string): Promise<void> {
  await (await db()).execute({ sql: "DELETE FROM schedules WHERE id = ?", args: [id] });
}

export async function saveScheduleRun(run: ScheduleRun): Promise<void> {
  await (await db()).execute({
    sql: `INSERT INTO schedule_runs (id, schedule_id, started_at, data) VALUES (?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
    args: [run.id, run.scheduleId, run.startedAt, JSON.stringify(run)],
  });
}

export async function listScheduleRuns(scheduleId?: string, limit = 60): Promise<ScheduleRun[]> {
  const rows = scheduleId
    ? await (await db()).execute({
        sql: "SELECT data FROM schedule_runs WHERE schedule_id = ? ORDER BY started_at DESC LIMIT ?",
        args: [scheduleId, limit],
      })
    : await (await db()).execute({
        sql: "SELECT data FROM schedule_runs ORDER BY started_at DESC LIMIT ?",
        args: [limit],
      });
  return rows.rows.map((r) => JSON.parse(String(r.data)) as ScheduleRun);
}

// ── memory provenance (Module E) ────────────────────────────────────────

export async function saveMemoryProvenance(entry: MemoryProvenanceEntry): Promise<void> {
  await (await db()).execute({
    sql: "INSERT INTO memory_provenance (id, scope, when_ts, data) VALUES (?, ?, ?, ?)",
    args: [entry.id, entry.scope, entry.when, JSON.stringify(entry)],
  });
}

export async function listMemoryProvenance(scope?: MemoryScope, limit = 100): Promise<MemoryProvenanceEntry[]> {
  const rows = scope
    ? await (await db()).execute({
        sql: "SELECT data FROM memory_provenance WHERE scope = ? ORDER BY when_ts DESC LIMIT ?",
        args: [scope, limit],
      })
    : await (await db()).execute({
        sql: "SELECT data FROM memory_provenance ORDER BY when_ts DESC LIMIT ?",
        args: [limit],
      });
  return rows.rows.map((r) => JSON.parse(String(r.data)) as MemoryProvenanceEntry);
}

// ── skills (Module F) ───────────────────────────────────────────────────

export async function saveSkill(skill: SkillDefinition): Promise<void> {
  await (await db()).execute({
    sql: "INSERT INTO skills (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
    args: [skill.id, JSON.stringify(skill)],
  });
}

export async function listSkillRows(): Promise<SkillDefinition[]> {
  const rows = await (await db()).execute("SELECT data FROM skills");
  return rows.rows.map((r) => JSON.parse(String(r.data)) as SkillDefinition);
}

export async function deleteSkillRow(id: string): Promise<void> {
  await (await db()).execute({ sql: "DELETE FROM skills WHERE id = ?", args: [id] });
}

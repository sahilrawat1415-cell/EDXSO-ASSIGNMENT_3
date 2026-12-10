// Types shared by the server and the browser. Everything here is plain JSON.

export type ApprovalMode = "ask" | "controlled" | "full";

export interface ControlledPolicy {
  /** Tool names or prefixes pre-approved for autonomous execution within limits. */
  allowedTools: string[];
  /** Maximum external/write tool executions per task/turn before requiring approval. */
  maxExternalCallsPerRun: number;
  /** Optional URL host allowlist for web/browser writes or external calls (empty = unrestricted). */
  allowedDomains: string[];
  /** Optional owner/repo allowlist for GitHub writes (empty = unrestricted). */
  allowedRepos: string[];
  /** Always require human approval for destructive/external-send actions regardless of allowlist. */
  blockDestructive: boolean;
}

export interface BotTools {
  /** Tavily / HTTP search, extract and crawl. */
  webSearch: boolean;
  /** Read and update MEMORY.md across agent/room/project scopes. */
  memory: boolean;
  /** Let the model write one TypeScript function that calls several tools at once. */
  codeMode: boolean;
  /** A cloud or local browser the bot can drive. */
  browser: boolean;
  /** The bot may stop and ask you a question with a card in chat. */
  askUser: boolean;
  /** Data & spreadsheet analysis (CSV/XLSX parsing, funnel calculations, SVG charts). */
  dataAnalysis: boolean;
  /** File workspace read/write inside data/artifacts. */
  files: boolean;
}

export interface Bot {
  id: string;
  name: string;
  /** Lowercase handle used for @mentions in rooms. */
  handle: string;
  title: string;
  description: string;
  instructions: string;
  emoji: string;
  color: string;
  model: string;
  /** Ordered fallback model IDs used when the primary model fails or rate-limits. */
  fallbackModels: string[];
  tools: BotTools;
  /** Reusable skill IDs dynamically loaded by this agent. */
  skills: string[];
  /** Connection ids this bot may use: `composio:<toolkit>`, `mcp:<serverId>`, or `native:<provider>`. */
  connections: string[];
  approval: ApprovalMode;
  controlledPolicy?: ControlledPolicy;
  expectedOutputFormat?: string;
  isChiefOfStaff?: boolean;
  pinned: boolean;
  createdAt: string;
}

export type BotInput = Omit<Bot, "id" | "createdAt" | "handle" | "connections" | "skills" | "fallbackModels"> & {
  handle?: string;
  connections?: string[];
  skills?: string[];
  fallbackModels?: string[];
};

export type RoomResponder = "chief_of_staff" | "auto" | "lead" | "everyone";

export interface Room {
  id: string;
  name: string;
  topic: string;
  emoji: string;
  memberIds: string[];
  leadId: string | null;
  responder: RoomResponder;
  /** Shared project memory namespace (defaults to room:<id> if omitted). */
  projectId?: string;
  maxHandoffs?: number;
  pinned: boolean;
  createdAt: string;
}

export type RoomInput = Omit<Room, "id" | "createdAt">;

/** `dm:<botId>` or `room:<roomId>`. */
export type ConversationId = string;

export interface Source {
  title: string;
  url: string;
}

export type ToolStatus = "running" | "awaiting-approval" | "done" | "error" | "denied";

export type Part =
  | { kind: "text"; text: string }
  | { kind: "reasoning"; text: string }
  | {
      kind: "tool";
      toolCallId: string;
      name: string;
      label: string;
      detail?: string;
      status: ToolStatus;
      preview?: string;
      sources?: Source[];
      simulated?: boolean;
    }
  | {
      kind: "question";
      toolCallId: string;
      question: string;
      options: { label: string; description?: string }[];
      answer?: string;
    };

export type MessageStatus = "streaming" | "done" | "error" | "stopped";

export interface RouteNote {
  by: "mention" | "jev" | "lead" | "everyone" | "handoff" | "chief_of_staff";
  confidence?: number;
  taskId?: string;
  runId?: string;
}

export interface ChatMessage {
  id: string;
  conversationId: ConversationId;
  role: "user" | "bot" | "notice";
  botId?: string;
  createdAt: string;
  status: MessageStatus;
  parts: Part[];
  model?: string;
  simulated?: boolean;
  usage?: { input: number; output: number; costUsd: number | null };
  route?: RouteNote;
  error?: string;
}

export interface ConversationSummary {
  id: ConversationId;
  lastMessage?: { text: string; createdAt: string; author: string };
  running: string[];
  unread: number;
}

export type ProviderId = "nebius" | "openai" | "anthropic" | "google" | "groq" | "openrouter" | "ollama" | "custom" | "mock";

export interface ModelOption {
  id: string;
  label: string;
  provider: string;
  context: number;
  tools: boolean;
  reasoning: boolean;
  vision: boolean;
  inputPerM: number | null;
  outputPerM: number | null;
  live: boolean;
  local?: boolean;
  tier?: "fast" | "balanced" | "reasoning" | "code";
}

export interface ProviderConfigPublic {
  id: ProviderId;
  name: string;
  configured: boolean;
  source: "env" | "settings" | "local" | "none";
  baseUrl?: string;
  defaultModel?: string;
}

export interface TaskRoutingConfig {
  enabled: boolean;
  fastModel: string;
  balancedModel: string;
  reasoningModel: string;
  codeModel: string;
  fallbackOrder: string[];
}

export interface AppStatus {
  mock: boolean;
  ollamaRunning: boolean;
  keys: {
    nebius: boolean;
    openai: boolean;
    anthropic: boolean;
    google: boolean;
    groq: boolean;
    openrouter: boolean;
    tavily: boolean;
    jev: boolean;
    browserbase: boolean;
    composio: boolean;
    github: boolean;
    slack: boolean;
    notion: boolean;
    gmail: boolean;
  };
  providers: ProviderConfigPublic[];
  dataDir: string;
}

// ── Memory & Provenance (Module E) ──────────────────────────────────────

export type MemoryScope = `agent:${string}` | `room:${string}` | `project:${string}`;

export interface MemoryProvenanceEntry {
  id: string;
  scope: MemoryScope;
  section: string;
  what: string;
  when: string;
  by: string;
  why: string;
  action: "add" | "edit" | "manual_edit";
}

// ── Skills (Module F) ───────────────────────────────────────────────────

export interface SkillDefinition {
  id: string;
  name: string;
  category: string;
  description: string;
  triggers: string[];
  recommendedTools: string[];
  instructions: string;
  outputFormat: string;
  builtIn: boolean;
  updatedAt: string;
}

// ── Autonomous Execution Engine & Chief of Staff (Modules A, C, D) ──────

export type TaskStatus =
  | "pending"
  | "blocked"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "cancelled"
  | "timed_out";

export type TaskComplexity = "fast" | "balanced" | "reasoning" | "code";

export interface ExecutionTask {
  id: string;
  runId: string;
  title: string;
  description: string;
  assignedBotId: string;
  dependsOn: string[];
  requiredSkills: string[];
  complexity: TaskComplexity;
  status: TaskStatus;
  approvalRequired: boolean;
  retryCount: number;
  maxRetries: number;
  timeoutMs: number;
  modelUsed?: string;
  toolsUsed?: string[];
  startedAt?: string;
  completedAt?: string;
  output?: string;
  error?: string;
  tokensUsed?: number;
  costUsd?: number | null;
  simulated?: boolean;
}

export type RunStatus =
  | "planning"
  | "running"
  | "awaiting_approval"
  | "interrupted"
  | "consolidating"
  | "completed"
  | "failed"
  | "cancelled";

export interface CollaborationEvent {
  id: string;
  runId: string;
  taskId?: string;
  fromBotId: string;
  toBotId?: string;
  kind: "plan" | "delegate" | "question" | "research_share" | "challenge" | "verify" | "artifact" | "interrupt" | "recovery";
  summary: string;
  createdAt: string;
}

export interface WorkflowRun {
  id: string;
  conversationId: ConversationId;
  roomId?: string;
  chiefBotId: string;
  goal: string;
  status: RunStatus;
  summary?: string;
  finalOutput?: string;
  interruptionNote?: string;
  tasks: ExecutionTask[];
  collaboration: CollaborationEvent[];
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  totalTokens: number;
  totalCostUsd: number;
  simulated: boolean;
  error?: string;
}

// ── Security, Approval Centre & Audit Logs (Module G) ───────────────────

export type ApprovalStatus = "pending" | "approved" | "rejected" | "cancelled" | "executed";
export type RiskLevel = "low" | "medium" | "high";

export interface ApprovalRequest {
  id: string;
  conversationId?: ConversationId;
  runId?: string;
  taskId?: string;
  botId: string;
  toolCallId?: string;
  toolName: string;
  actionTitle: string;
  preview: string;
  argsJson: string;
  target?: string;
  risk: RiskLevel;
  policyReason: string;
  status: ApprovalStatus;
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
  decisionNote?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  botId: string;
  runId?: string;
  taskId?: string;
  toolName: string;
  action: string;
  approvalMode: ApprovalMode;
  decision: "auto_allowed" | "controlled_allowed" | "approval_requested" | "approved" | "rejected" | "blocked" | "executed" | "failed" | "cancelled";
  executed: boolean;
  detail: string;
  simulated?: boolean;
  prevHash?: string;
  entryHash?: string;
}

// ── Integrations (Module H) ─────────────────────────────────────────────

export type IntegrationBadge = "live" | "mock" | "disconnected";

export interface NativeIntegrationInfo {
  id: "github" | "slack" | "notion" | "gmail" | "tavily" | "browserbase" | "composio";
  name: string;
  description: string;
  status: IntegrationBadge;
  capabilities: string[];
  configuredVia: "env" | "settings" | "none";
  details?: string;
}

// ── Scheduled Workflows (Module I) ──────────────────────────────────────

export interface ScheduleRun {
  id: string;
  scheduleId: string;
  workflowRunId?: string;
  status: "running" | "completed" | "failed";
  startedAt: string;
  completedAt?: string;
  outputPreview?: string;
  error?: string;
  simulated?: boolean;
}

export interface ScheduledWorkflow {
  id: string;
  name: string;
  description: string;
  targetConversationId: ConversationId;
  prompt: string;
  /** Interval preset ('15m' | 'hourly' | 'daily' | 'weekly') or 5-field cron expression. */
  schedule: string;
  enabled: boolean;
  lastRunAt?: string;
  nextRunAt?: string;
  lastStatus?: "completed" | "failed" | "running";
  lastError?: string;
  failureCount: number;
  createdAt: string;
}

/** Events the server pushes to the browser over one SSE stream. */
export type ServerEvent =
  | { type: "message"; message: ChatMessage }
  | { type: "delta"; conversationId: ConversationId; messageId: string; partIndex: number; kind: "text" | "reasoning"; delta: string }
  | { type: "running"; conversationId: ConversationId; botIds: string[] }
  | { type: "bots-changed" }
  | { type: "rooms-changed" }
  | { type: "memory-changed"; botId: string; scope?: MemoryScope }
  | { type: "browser-session"; botId: string; liveUrl: string | null }
  | { type: "connections-changed" }
  | { type: "run-updated"; run: WorkflowRun }
  | { type: "approval-updated"; approval: ApprovalRequest }
  | { type: "schedule-updated"; schedule: ScheduledWorkflow }
  | { type: "audit-logged"; entry: AuditLogEntry };

/** An app from Composio's catalog, with this install's connection state. */
export interface ComposioApp {
  slug: string;
  name: string;
  logo?: string;
  connected: boolean;
}

/** A remote or local MCP server you added. The token never leaves the server. */
export interface McpServer {
  id: string;
  name: string;
  transport: "http" | "stdio";
  url: string;
  command?: string;
  args?: string[];
  approved: boolean;
  hasToken: boolean;
  headerNames: string[];
}

export interface ConnectionsState {
  composio: { enabled: boolean; apps: ComposioApp[]; error?: string };
  mcpServers: McpServer[];
  nativeIntegrations: NativeIntegrationInfo[];
}

/** Something a bot can be given access to. */
export interface ConnectionOption {
  id: string;
  name: string;
  kind: "composio" | "mcp" | "native";
  logo?: string;
  status?: IntegrationBadge;
}

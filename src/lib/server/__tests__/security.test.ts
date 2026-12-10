import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const testDataDir = mkdtempSync(join(tmpdir(), "ocb-sec-"));
process.env.OPENCREWBOT_DATA_DIR = testDataDir;

describe("Module G Security, Approval Blocking, Hash-Chained Audit & Stdio MCP Guard", () => {
  let service: typeof import("../service");
  let db: typeof import("../db");
  let security: typeof import("../security");
  let mcpServers: typeof import("../mcp-servers");

  beforeAll(async () => {
    service = await import("../service");
    db = await import("../db");
    security = await import("../security");
    mcpServers = await import("../mcp-servers");
    await service.boot();
  });

  afterAll(async () => {
    try {
      (await db.db()).close();
    } catch {
      // ignore
    }
    try {
      rmSync(testDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // ignore
    }
  });

  it("Ask First: guarantees rejected actions NEVER execute and records non-execution in audit log", async () => {
    const bots = await db.listBots();
    const askBot = { ...bots[0], approval: "ask" as const };
    let executedCount = 0;

    const gatePromise = security.gateExternalAction({
      bot: askBot,
      conversationId: `dm:${askBot.id}`,
      toolName: "email_send",
      actionTitle: "Send outbound partner email",
      preview: "To: partner@example.org | Subject: Demo",
      args: { to: "partner@example.org", subject: "Demo" },
      execute: async () => {
        executedCount += 1;
        return { sent: true };
      },
    });

    await new Promise((r) => setTimeout(r, 40));
    const pending = await db.listApprovalRequests("pending");
    const req = pending.find((p) => p.toolName === "email_send");
    expect(req).toBeDefined();

    await security.resolveApprovalRequest(req!.id, false, "Blocked by reviewer");
    const outcome = await gatePromise;

    expect(outcome.executed).toBe(false);
    expect(outcome.status).toBe("rejected");
    expect(executedCount).toBe(0);

    const logs = await db.listAuditLogs(30);
    expect(logs.some((l) => l.toolName === "email_send" && l.decision === "rejected" && l.executed === false)).toBe(true);
  });

  it("Ask First: executes exactly once when explicitly approved", async () => {
    const bots = await db.listBots();
    const askBot = { ...bots[0], approval: "ask" as const };
    let executedCount = 0;

    const gatePromise = security.gateExternalAction({
      bot: askBot,
      conversationId: `dm:${askBot.id}`,
      toolName: "slack_send_message",
      actionTitle: "Post approved summary",
      preview: "#exec: Approved update",
      args: { channel: "#exec", text: "Approved update" },
      execute: async () => {
        executedCount += 1;
        return { ts: "1234.56" };
      },
    });

    await new Promise((r) => setTimeout(r, 40));
    const pending = await db.listApprovalRequests("pending");
    const req = pending.find((p) => p.toolName === "slack_send_message");
    expect(req).toBeDefined();

    await security.resolveApprovalRequest(req!.id, true, "Approved");
    const outcome = await gatePromise;
    expect(outcome.executed).toBe(true);
    expect(executedCount).toBe(1);
  });

  it("Controlled Access: enforces allowlists, domain/repo scopes, destructive blocks, and quotas", async () => {
    const bots = await db.listBots();
    const controlledBot = {
      ...bots[0],
      approval: "controlled" as const,
      controlledPolicy: {
        allowedTools: ["github_inspect_repo", "browser_click"],
        maxExternalCallsPerRun: 2,
        allowedDomains: ["meetuniversity.com"],
        allowedRepos: ["Studio1-OSS/OpenCrewBot"],
        blockDestructive: true,
      },
    };

    expect(security.evaluateActionPolicy(controlledBot, "github_inspect_repo", { repo: "Studio1-OSS/OpenCrewBot" }, "q1").decision).toBe("allow");
    expect(security.evaluateActionPolicy(controlledBot, "github_create_issue", { repo: "Studio1-OSS/OpenCrewBot" }, "q1").decision).toBe("ask");
    expect(security.evaluateActionPolicy(controlledBot, "browser_click", { url: "https://meetuniversity.com/about" }, "q1").decision).toBe("allow");
    expect(security.evaluateActionPolicy(controlledBot, "browser_click", { url: "https://evil.example.com" }, "q1").decision).toBe("ask");
    // Quota exhausted after 2 allowed external calls (browser_click counted as external; github_inspect_repo is read-only)
    expect(security.evaluateActionPolicy(controlledBot, "browser_click", { url: "https://meetuniversity.com/1" }, "q1").decision).toBe("allow");
    expect(security.evaluateActionPolicy(controlledBot, "browser_click", { url: "https://meetuniversity.com/2" }, "q1").decision).toBe("ask");
  });

  it("Append-only SQLite triggers block UPDATE/DELETE on audit_logs and SHA-256 chain verifies", async () => {
    await security.logAudit({
      botId: "system",
      toolName: "chain_check",
      action: "Test entry 1",
      approvalMode: "ask",
      decision: "executed",
      executed: true,
      detail: "Chain entry A",
    });
    await security.logAudit({
      botId: "system",
      toolName: "chain_check",
      action: "Test entry 2",
      approvalMode: "ask",
      decision: "rejected",
      executed: false,
      detail: "Chain entry B",
    });

    const chain = await security.verifyAuditChain();
    expect(chain.valid).toBe(true);
    expect(chain.count).toBeGreaterThanOrEqual(2);

    const client = await db.db();
    await expect(client.execute("UPDATE audit_logs SET data = '{}'")).rejects.toThrow(/append-only/i);
    await expect(client.execute("DELETE FROM audit_logs")).rejects.toThrow(/append-only/i);
  });

  it("Stdio MCP guard blocks spawning local commands until approved in Approval Centre", async () => {
    const added = await mcpServers.addServer({
      name: "Local Test Stdio",
      transport: "stdio",
      command: "node",
      args: ["-e", "console.log('hi')"],
    });

    expect(added.server.approved).toBe(false);
    expect(added.approvalId).toBeDefined();

    // Must refuse to spawn before human approval
    await expect(mcpServers.testServer(added.server.id)).rejects.toThrow(/awaiting approval/i);
    const blockedTools = await mcpServers.mcpTools([added.server.id], "test-client");
    expect(blockedTools.errors.some((e) => /awaiting approval/i.test(e))).toBe(true);

    // Rejecting keeps it blocked
    await security.resolveApprovalRequest(added.approvalId!, false, "Do not spawn local process");
    const listAfterReject = await mcpServers.listServers();
    expect(listAfterReject.find((s) => s.id === added.server.id)?.approved).toBe(false);

    // Adding another and approving unlocks approved=true
    const second = await mcpServers.addServer({
      name: "Approved Stdio",
      transport: "stdio",
      command: "node",
      args: ["-v"],
    });
    await security.resolveApprovalRequest(second.approvalId!, true, "Approved by reviewer");
    const listAfterApprove = await mcpServers.listServers();
    expect(listAfterApprove.find((s) => s.id === second.server.id)?.approved).toBe(true);
  });
});

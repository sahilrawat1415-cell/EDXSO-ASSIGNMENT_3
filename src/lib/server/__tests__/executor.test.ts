import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkflowRun } from "@/lib/shared/types";

const testDataDir = mkdtempSync(join(tmpdir(), "ocb-exec-"));
process.env.OPENCREWBOT_DATA_DIR = testDataDir;

describe("Modules A, C, D: DAG Parallel Execution, Failure Recovery, Interruption & Generic Business Orchestration", () => {
  let service: typeof import("../service");
  let db: typeof import("../db");
  let executor: typeof import("../executor");
  let orchestrator: typeof import("../orchestrator");

  beforeAll(async () => {
    service = await import("../service");
    db = await import("../db");
    executor = await import("../executor");
    orchestrator = await import("../orchestrator");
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

  it("sanitizes cyclic & dangling dependencies without deadlocking", () => {
    const cleaned = executor.sanitizeDag([
      {
        id: "t1",
        runId: "r1",
        title: "A",
        description: "A",
        assignedBotId: "b1",
        dependsOn: ["t2", "nonexistent", "t1"],
        requiredSkills: [],
        complexity: "fast",
        status: "pending",
        approvalRequired: false,
        retryCount: 0,
        maxRetries: 1,
        timeoutMs: 10000,
      },
      {
        id: "t2",
        runId: "r1",
        title: "B",
        description: "B",
        assignedBotId: "b1",
        dependsOn: ["t1"],
        requiredSkills: [],
        complexity: "fast",
        status: "pending",
        approvalRequired: false,
        retryCount: 0,
        maxRetries: 1,
        timeoutMs: 10000,
      },
    ]);
    expect(cleaned.every((t) => !t.dependsOn.includes("nonexistent") && !t.dependsOn.includes(t.id))).toBe(true);
    expect(cleaned.some((t) => t.dependsOn.length === 0)).toBe(true);
  });

  it("executes independent DAG branches concurrently (parallel timing verified) and consolidates new business goal", async () => {
    const bots = await db.listBots();
    const mockBots = await Promise.all(bots.slice(0, 4).map((b) => service.updateBot(b.id, { model: "mock/scripted", fallbackModels: [] })));
    const rooms = await db.listRooms();

    // Direct parallel timing proof: 2 root tasks each taking 120ms finish together in <210ms
    const parallelRun: WorkflowRun = {
      id: "run-parallel-timing",
      conversationId: `room:${rooms[0].id}`,
      chiefBotId: mockBots[0].id,
      goal: "Parallel verification",
      status: "planning",
      tasks: [
        {
          id: "p1",
          runId: "run-parallel-timing",
          title: "Branch 1",
          description: "Parallel branch 1",
          assignedBotId: mockBots[0].id,
          dependsOn: [],
          requiredSkills: [],
          complexity: "fast",
          status: "pending",
          approvalRequired: false,
          retryCount: 0,
          maxRetries: 0,
          timeoutMs: 5000,
        },
        {
          id: "p2",
          runId: "run-parallel-timing",
          title: "Branch 2",
          description: "Parallel branch 2",
          assignedBotId: mockBots[1].id,
          dependsOn: [],
          requiredSkills: [],
          complexity: "fast",
          status: "pending",
          approvalRequired: false,
          retryCount: 0,
          maxRetries: 0,
          timeoutMs: 5000,
        },
        {
          id: "p3",
          runId: "run-parallel-timing",
          title: "Join",
          description: "Merge branch 1 & 2",
          assignedBotId: mockBots[2].id,
          dependsOn: ["p1", "p2"],
          requiredSkills: [],
          complexity: "balanced",
          status: "pending",
          approvalRequired: false,
          retryCount: 0,
          maxRetries: 0,
          timeoutMs: 5000,
        },
      ],
      collaboration: [],
      createdAt: new Date().toISOString(),
      totalTokens: 0,
      totalCostUsd: 0,
      simulated: true,
    };

    const start = Date.now();
    await executor.runDagTasks(parallelRun, {
      runTask: async ({ taskId }) => {
        await new Promise((r) => setTimeout(r, 120));
        return { text: `Done ${taskId}`, modelUsed: "mock/scripted", tokensUsed: 10, costUsd: 0, simulated: true };
      },
    });
    const elapsed = Date.now() - start;
    // Two 120ms parallel tasks + one 120ms join task = ~240ms (sequential would be >=360ms)
    expect(elapsed).toBeLessThan(340);
    expect(parallelRun.tasks.every((t) => t.status === "completed")).toBe(true);

    // Full Chief of Staff orchestration for a brand-new non-MeetUniversity business
    const run = await orchestrator.orchestrateRoomGoal(
      { ...rooms[0], memberIds: mockBots.map((b) => b.id), leadId: mockBots[0].id },
      "Create a go-to-market strategy and financial pricing plan for an AI Cold-Chain Logistics SaaS",
    );
    expect(run.status).toBe("completed");
    expect(run.tasks.length).toBeGreaterThanOrEqual(3);
    expect(run.finalOutput).toContain("Consolidated");
  });

  it("isolates timeout failures, blocks dependents, auto-retries, manually retries, cancels, and recovers on boot", async () => {
    const bots = await db.listBots();
    const mockBot = await service.updateBot(bots[0].id, { model: "mock/scripted", fallbackModels: [] });

    // 1) Auto-retry succeeds on attempt 2
    let retryAttempts = 0;
    const autoRetryRun: WorkflowRun = {
      id: "run-auto-retry",
      conversationId: "room:test",
      chiefBotId: mockBot.id,
      goal: "Test automatic retry",
      status: "planning",
      tasks: [
        {
          id: "r1",
          runId: "run-auto-retry",
          title: "Flaky Task",
          description: "Fails once then succeeds",
          assignedBotId: mockBot.id,
          dependsOn: [],
          requiredSkills: [],
          complexity: "fast",
          status: "pending",
          approvalRequired: false,
          retryCount: 0,
          maxRetries: 1,
          timeoutMs: 10_000,
        },
      ],
      collaboration: [],
      createdAt: new Date().toISOString(),
      totalTokens: 0,
      totalCostUsd: 0,
      simulated: true,
    };
    await executor.runDagTasks(autoRetryRun, {
      runTask: async () => {
        retryAttempts += 1;
        if (retryAttempts === 1) throw new Error("Transient 429 rate limit");
        return { text: "Recovered on retry", modelUsed: "mock/scripted", tokensUsed: 20, costUsd: 0, simulated: true };
      },
    });
    expect(retryAttempts).toBe(2);
    expect(autoRetryRun.tasks[0].status).toBe("completed");
    expect(autoRetryRun.tasks[0].retryCount).toBe(1);

    // 2) Permanent timeout blocks downstream dependents while independent branch completes, then manual retry recovers
    const failRun: WorkflowRun = {
      id: "run-fail-test",
      conversationId: "room:test",
      chiefBotId: mockBot.id,
      goal: "Test failure isolation and manual recovery",
      status: "planning",
      tasks: [
        {
          id: "t1",
          runId: "run-fail-test",
          title: "Independent A",
          description: "Succeeds",
          assignedBotId: mockBot.id,
          dependsOn: [],
          requiredSkills: [],
          complexity: "fast",
          status: "pending",
          approvalRequired: false,
          retryCount: 0,
          maxRetries: 0,
          timeoutMs: 10_000,
        },
        {
          id: "t2",
          runId: "run-fail-test",
          title: "Timed-out upstream",
          description: "Times out on first run",
          assignedBotId: mockBot.id,
          dependsOn: [],
          requiredSkills: [],
          complexity: "fast",
          status: "pending",
          approvalRequired: false,
          retryCount: 0,
          maxRetries: 0,
          timeoutMs: 10_000,
        },
        {
          id: "t3",
          runId: "run-fail-test",
          title: "Dependent on t2",
          description: "Blocked until t2 recovers",
          assignedBotId: mockBot.id,
          dependsOn: ["t2"],
          requiredSkills: [],
          complexity: "fast",
          status: "pending",
          approvalRequired: false,
          retryCount: 0,
          maxRetries: 0,
          timeoutMs: 10_000,
        },
      ],
      collaboration: [],
      createdAt: new Date().toISOString(),
      totalTokens: 0,
      totalCostUsd: 0,
      simulated: true,
    };

    await db.saveWorkflowRun(failRun);
    await executor.runDagTasks(failRun, {
      runTask: async ({ taskId }) => {
        if (taskId === "t2") throw new Error("Task timed out after 5s");
        return { text: `Output ${taskId}`, modelUsed: "mock/scripted", tokensUsed: 15, costUsd: 0, simulated: true };
      },
    });

    expect(failRun.tasks.find((t) => t.id === "t1")?.status).toBe("completed");
    expect(failRun.tasks.find((t) => t.id === "t2")?.status).toBe("timed_out");
    expect(failRun.tasks.find((t) => t.id === "t3")?.status).toBe("blocked");

    const recovered = await executor.retryRunTask(failRun.id, "t2");
    expect(recovered.tasks.every((t) => t.status === "completed")).toBe(true);

    // 3) Mid-run interruption & adaptation
    const adapted = await orchestrator.interruptAndAdaptWorkflowRun(recovered.id, "Add 2027 compliance checklist");
    expect(adapted.interruptionNote).toBe("Add 2027 compliance checklist");
    expect(adapted.collaboration.some((c) => c.kind === "interrupt")).toBe(true);

    // 4) Startup crash recovery & cancellation
    await db.saveWorkflowRun({
      ...adapted,
      id: "run-boot-recover",
      status: "running",
      tasks: [{ ...adapted.tasks[0], status: "running" }],
    });
    await executor.recoverInterruptedRunsOnBoot();
    const bootRecovered = await db.getWorkflowRun("run-boot-recover");
    expect(bootRecovered?.status).toBe("interrupted");
    expect(bootRecovered?.tasks[0].status).toBe("pending");

    const cancelled = await executor.cancelWorkflowRun("run-boot-recover");
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.tasks[0].status).toBe("cancelled");
  });
});

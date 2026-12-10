import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const testDataDir = mkdtempSync(join(tmpdir(), "ocb-int-"));
process.env.OPENCREWBOT_DATA_DIR = testDataDir;

describe("Modules H, I, J: Live Integrations, Keyless Web Search, Scheduler & Multi-Model", () => {
  let service: typeof import("../service");
  let db: typeof import("../db");
  let integrations: typeof import("../integrations");
  let scheduler: typeof import("../scheduler");
  let models: typeof import("../models");

  beforeAll(async () => {
    service = await import("../service");
    db = await import("../db");
    integrations = await import("../integrations");
    scheduler = await import("../scheduler");
    models = await import("../models");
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

  it("runs live GitHub repo inspection, live keyless web search, and live webpage fetch", async () => {
    const repo = await integrations.githubInspectRepo("Studio1-OSS/OpenCrewBot");
    expect(repo.live).toBe(true);
    expect(repo.topFiles).toContain("package.json");

    const search = await integrations.liveDuckDuckGoSearch("Higher education", 3);
    expect(search.live).toBe(true);
    expect(search.results.length).toBeGreaterThan(0);

    const page = await integrations.liveFetchWebPage("https://www.meetuniversity.com/");
    expect(page.live).toBe(true);
    expect(page.title.length).toBeGreaterThan(0);
    expect(page.text.length).toBeGreaterThan(20);
  });

  it("supports schedule creation, pause/resume, manual execution, and failure reporting", async () => {
    const bots = await db.listBots();
    const mockBot = await service.updateBot(bots[0].id, { model: "mock/scripted", fallbackModels: [] });

    const goodSched = await scheduler.createScheduledWorkflow({
      name: "Daily Briefing",
      targetConversationId: `dm:${mockBot.id}`,
      prompt: "Summarize priorities",
      schedule: "0 9 * * 1",
      enabled: true,
    });
    expect(goodSched.nextRunAt).toBeTruthy();

    const paused = await scheduler.setScheduleEnabled(goodSched.id, false);
    expect(paused.enabled).toBe(false);

    const runResult = await scheduler.executeScheduledWorkflow(goodSched.id);
    expect(runResult.status).toBe("completed");

    // Failure reporting when target bot does not exist
    const badSched = await scheduler.createScheduledWorkflow({
      name: "Broken Target Schedule",
      targetConversationId: "dm:nonexistent",
      prompt: "Should record failure",
      schedule: "daily",
      enabled: true,
    });
    const failedRun = await scheduler.executeScheduledWorkflow(badSched.id);
    expect(failedRun.status).toBe("failed");
    expect(failedRun.error).toContain("no longer exists");

    const updated = (await scheduler.listSchedulesAndRuns()).schedules.find((s) => s.id === badSched.id);
    expect(updated?.failureCount).toBe(1);
    expect(updated?.lastStatus).toBe("failed");
  });

  it("auto-discovers Ollama when running and respects explicit mock/scripted selection", async () => {
    const bots = await db.listBots();
    const explicitMock = await models.resolveExecutionModel({ ...bots[0], model: "mock/scripted" }, "balanced");
    expect(explicitMock.simulated).toBe(true);

    const ollama = await models.discoverOllama(true);
    if (ollama.running && ollama.models.length > 0) {
      const liveResolved = await models.resolveExecutionModel({ ...bots[0], model: ollama.models[0].id }, "balanced");
      expect(liveResolved.simulated).toBe(false);
      expect(liveResolved.modelId.startsWith("ollama/")).toBe(true);
    }

    await models.updateVaultSecrets({ groqApiKey: "gsk_test_key_12345" });
    try {
      const groqResolved = await models.resolveExecutionModel({ ...bots[0], model: "groq/qwen/qwen3.8-27b" }, "balanced");
      expect(groqResolved.simulated).toBe(false);
      expect(groqResolved.modelId).toBe("groq/qwen/qwen3.8-27b");
      const fallbacks = await models.listFallbackModelIds("google/gemini-3-flash-preview", "fast");
      expect(fallbacks).toContain("groq/qwen/qwen3.8-27b");

      // Custom routing.fallbackOrder takes precedence while keeping local Ollama in chain if running
      const customOrder = ollama.running && ollama.models.length > 0 ? [ollama.models[0].id, "groq/qwen/qwen3.8-27b"] : ["groq/qwen/qwen3.8-27b"];
      await models.saveRoutingConfig({
        enabled: true,
        fastModel: "",
        balancedModel: "",
        reasoningModel: "",
        codeModel: "",
        fallbackOrder: customOrder,
      });
      const orderedFallbacks = await models.listFallbackModelIds("google/gemini-3-flash-preview", "balanced");
      expect(orderedFallbacks[0]).toBe(customOrder[0]);
      if (ollama.running && ollama.models.length > 0) {
        expect(orderedFallbacks).toContain(ollama.models[0].id);
      }

      const { taskNeedsWebSearch } = await import("../tools");
      const analystBot = bots.find((b) => !b.tools.webSearch) ?? { ...bots[0], tools: { ...bots[0].tools, webSearch: false } };
      expect(taskNeedsWebSearch(analystBot, "Research NVIDIA competitor pricing and lock-in", true)).toBe(true);
      expect(taskNeedsWebSearch(analystBot, "Analyze meetuniversity_sales_sample.csv spreadsheet", true)).toBe(false);

      const status = await models.getAppStatus();
      expect(status.keys.groq).toBe(true);
    } finally {
      await models.updateVaultSecrets({ groqApiKey: "" });
    }
  });
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const testDataDir = mkdtempSync(join(tmpdir(), "ocb-mem-"));
process.env.OPENCREWBOT_DATA_DIR = testDataDir;

describe("Module E & Demo 6: Persistent Multi-Scope Memory, Secret Redaction & Provenance", () => {
  let service: typeof import("../service");
  let db: typeof import("../db");
  let memoryFiles: typeof import("../memory-files");

  beforeAll(async () => {
    service = await import("../service");
    db = await import("../db");
    memoryFiles = await import("../memory-files");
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

  it("persists individual, room, and project memory, redacts secrets, and updates prompts on manual edit", async () => {
    const bots = await db.listBots();
    const rooms = await db.listRooms();
    const bot = bots[0];
    const room = rooms[0];

    memoryFiles.appendMemory(
      bot.id,
      "Always include EUR pricing. Secret sk-1234567890abcdef and password=topsecretpass",
      "User Preferences",
      { by: "User", why: "Demo 6 preference capture" },
    );

    const stored = memoryFiles.readMemory(bot.id);
    expect(stored).toContain("Always include EUR pricing.");
    expect(stored).not.toContain("sk-1234567890abcdef");
    expect(stored).not.toContain("topsecretpass");
    expect(stored).toContain("redacted");

    // User manually corrects MEMORY.md
    const editRes = memoryFiles.editMemory(bot.id, "Always include EUR pricing.", "Always include USD and INR pricing.", {
      by: "Human Editor",
      why: "Updated currency rule",
    });
    expect(editRes.ok).toBe(true);
    expect(memoryFiles.memoryForPrompt(bot.id).text).toContain("Always include USD and INR pricing.");

    // Shared room & project memory scopes
    memoryFiles.appendScopedMemory(`room:${room.id}`, "Room agreed on Friday deadline", "Decisions", {
      by: bot.name,
      why: "Room sync",
    });
    memoryFiles.appendScopedMemory("project:custom-saas", "Target mid-market CFOs", "Key Decisions", {
      by: "Chief of Staff",
      why: "Project kickoff",
    });

    const shared = memoryFiles.sharedMemoryForPrompt(room.id, "custom-saas");
    expect(shared.roomText).toContain("Friday deadline");
    expect(shared.projectText).toContain("mid-market CFOs");

    const prov = await memoryFiles.getProvenance(`agent:${bot.id}`);
    expect(prov.some((p) => p.why === "Demo 6 preference capture" && p.action === "add")).toBe(true);
    expect(prov.some((p) => p.why === "Updated currency rule" && p.action === "edit")).toBe(true);
  });
});

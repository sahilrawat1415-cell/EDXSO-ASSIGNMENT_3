import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const testDataDir = mkdtempSync(join(tmpdir(), "ocb-skills-"));
process.env.OPENCREWBOT_DATA_DIR = testDataDir;

function buildMinimalXlsx(rows: string[][]): Uint8Array {
  const sheetRows = rows
    .map((r, rIdx) => {
      const cells = r
        .map((val, cIdx) => {
          const col = String.fromCharCode(65 + cIdx);
          const ref = `${col}${rIdx + 1}`;
          const isNum = /^-?\d+(\.\d+)?$/.test(val);
          return isNum
            ? `<c r="${ref}" t="n"><v>${val}</v></c>`
            : `<c r="${ref}" t="inlineStr"><is><t>${val}</t></is></c>`;
        })
        .join("");
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join("");

  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`;
  return zipSync({ "xl/worksheets/sheet1.xml": strToU8(sheetXml) });
}

describe("Modules B, F & Demo 3: Skills, NL Agent Factory & Safe CSV/XLSX Spreadsheet Analysis", () => {
  let service: typeof import("../service");
  let db: typeof import("../db");
  let skills: typeof import("../skills");
  let agentFactory: typeof import("../agent-factory");
  let spreadsheet: typeof import("../spreadsheet");

  beforeAll(async () => {
    service = await import("../service");
    db = await import("../db");
    skills = await import("../skills");
    agentFactory = await import("../agent-factory");
    spreadsheet = await import("../spreadsheet");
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

  it("loads >= 8 skills and dynamically selects skills matching prompt context", async () => {
    const all = await skills.listSkills();
    expect(all.length).toBeGreaterThanOrEqual(8);
    const matched = await skills.resolveDynamicSkills("Analyze this sales spreadsheet and build a financial forecast");
    expect(matched.some((s) => s.id === "data-analysis")).toBe(true);
    expect(matched.some((s) => s.id === "financial-modelling")).toBe(true);
  });

  it("creates a live specialist agent for a non-MeetUniversity domain via NL Factory", async () => {
    const res = await agentFactory.generateAgentFromNaturalLanguage(
      "Create an agent named Elena for Healthcare Clinic Lead Generation and Email Drafting with Ask First permissions",
      { createImmediately: true, modelOverride: "mock/scripted" },
    );
    expect(res.bot?.name).toBe("Elena");
    expect(res.bot?.skills).toContain("lead-generation");
    expect(res.bot?.skills).toContain("email-drafting");
    expect(res.bot?.approval).toBe("ask");
  });

  it("parses MeetUniversity CSV and arbitrary third-party .xlsx workbooks safely via fflate without exceljs/unzipper", async () => {
    const csvRes = await spreadsheet.analyzeSalesSpreadsheet(spreadsheet.SAMPLE_SALES_FILENAME);
    expect(csvRes.totals.leads).toBe(2730);
    expect(csvRes.totals.enrolled).toBe(259);
    expect(csvRes.totals.revenueUsd).toBe(303400);
    expect(csvRes.chartFiles.length).toBe(2);

    // Create a brand-new arbitrary business .xlsx file in artifacts and analyze it!
    const xlsxBytes = buildMinimalXlsx([
      ["clinic_city", "appointments", "revenue"],
      ["Austin", "120", "24000"],
      ["Denver", "95", "19000"],
      ["Seattle", "150", "31500"],
    ]);
    writeFileSync(join(testDataDir, "artifacts", "dental_clinics.xlsx"), xlsxBytes);

    const xlsxRes = await spreadsheet.analyzeSalesSpreadsheet("dental_clinics.xlsx");
    expect(xlsxRes.rowCount).toBe(3);
    expect(xlsxRes.numericSummary.appointments.sum).toBe(365);
    expect(xlsxRes.numericSummary.revenue.sum).toBe(74500);
    expect(xlsxRes.chartFiles.length).toBeGreaterThanOrEqual(1);
    expect(existsSync(join(testDataDir, "artifacts", xlsxRes.chartFiles[0]))).toBe(true);
    expect(readFileSync(join(testDataDir, "artifacts", xlsxRes.chartFiles[0]), "utf8")).toContain("<svg");
  });
});

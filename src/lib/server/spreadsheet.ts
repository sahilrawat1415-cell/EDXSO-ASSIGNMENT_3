// Deterministic Spreadsheet & Chart Engine (Demo 3 + arbitrary business CSV/XLSX analytics).
// Uses zero-dependency `fflate` for safe bounded ZIP/XML .xlsx extraction (no vulnerable unzipper)
// and an RFC-4180 CSV parser. Adapts automatically to any business dataset schema.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { ARTIFACTS_DIR } from "./config";

export const SAMPLE_SALES_FILENAME = "meetuniversity_sales_sample.csv";

const MAX_XLSX_COMPRESSED_BYTES = 10 * 1024 * 1024;
const MAX_XLSX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;

export function ensureSampleSpreadsheet(): string {
  mkdirSync(ARTIFACTS_DIR, { recursive: true });
  const target = join(/*turbopackIgnore: true*/ ARTIFACTS_DIR, SAMPLE_SALES_FILENAME);
  if (!existsSync(target)) {
    const csv = [
      "lead_id,product_line,segment,channel,region,leads,qualified,demo_or_counseling,enrolled,revenue_usd,acquisition_cost_usd,drop_reason",
      "MU-101,Aspirations,Class 11 Students,Instagram Ads,Delhi NCR,480,192,84,26,3900,1440,Price objection from parents",
      "MU-102,Aspirations,Class 11 Students,YouTube Creators,Mumbai,360,162,78,29,4350,1080,No follow-up after webinar",
      "MU-103,Aspirations,Class 12 Students,Organic Search,Bengaluru,290,145,76,34,5100,420,Exam timing clash",
      "MU-104,Aspirations,Class 11 Students,School Fairs,Pune,240,120,62,25,3750,860,Low counselor capacity",
      "MU-201,Study Abroad,UG Applicants,Google Search,Delhi NCR,310,168,94,38,45600,3100,Visa documentation anxiety",
      "MU-202,Study Abroad,PG Applicants,Referral,Hyderabad,185,126,88,46,64400,920,Scholarship clarity needed",
      "MU-203,Study Abroad,UG Applicants,Instagram Ads,Tier-2 Cities,420,134,42,11,13200,2520,Unqualified budget mismatch",
      "MU-204,Study Abroad,PG Applicants,LinkedIn,Chennai,140,84,52,24,33600,1400,Slow counselor response (>48h)",
      "MU-301,School Partnerships,Private K-12 Schools,Direct Outreach,North India,95,46,24,9,40500,1900,Long principal approval cycle",
      "MU-302,School Partnerships,IB / International Schools,Events & Webinars,West India,60,38,26,14,77000,1500,Integration timeline concerns",
      "MU-303,School Partnerships,Tier-2 CBSE Schools,Cold Email,South India,150,42,14,3,12000,750,Missing vernacular collateral",
    ].join("\n");
    writeFileSync(target, csv, "utf8");
  }
  return target;
}

export function listArtifactFiles(): Array<{ name: string; size: number; modifiedAt: string }> {
  mkdirSync(ARTIFACTS_DIR, { recursive: true });
  ensureSampleSpreadsheet();
  return readdirSync(ARTIFACTS_DIR, { withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => {
      const full = join(/*turbopackIgnore: true*/ ARTIFACTS_DIR, d.name);
      const buf = readFileSync(full);
      return { name: d.name, size: buf.byteLength, modifiedAt: new Date().toISOString() };
    });
}

function parseCsvLines(raw: string): string[][] {
  const rows: string[][] = [];
  let current: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') {
      if (inQuotes && raw[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      current.push(cell.trim());
      cell = "";
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && raw[i + 1] === "\n") i++;
      current.push(cell.trim());
      if (current.some((c) => c !== "")) rows.push(current);
      current = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || current.length > 0) {
    current.push(cell.trim());
    if (current.some((c) => c !== "")) rows.push(current);
  }
  return rows;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, "").toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

/** Safe, dependency-minimal .xlsx parser with decompression size caps. */
export function parseXlsxBuffer(buf: Uint8Array): string[][] {
  if (buf.byteLength > MAX_XLSX_COMPRESSED_BYTES) {
    throw new Error(`XLSX file exceeds max size (${MAX_XLSX_COMPRESSED_BYTES} bytes).`);
  }
  let totalUncompressed = 0;
  const entries = unzipSync(buf, {
    filter: (file) => {
      totalUncompressed += file.originalSize ?? 0;
      if (totalUncompressed > MAX_XLSX_UNCOMPRESSED_BYTES) {
        throw new Error("XLSX uncompressed payload exceeds safety limit.");
      }
      return file.name === "xl/sharedStrings.xml" || /^xl\/worksheets\/sheet1\.xml$/i.test(file.name);
    },
  });

  const sharedStrings: string[] = [];
  const ssBytes = entries["xl/sharedStrings.xml"];
  if (ssBytes) {
    const xml = strFromU8(ssBytes);
    const siMatches = xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
    for (const m of siMatches) {
      const tParts = [...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXmlEntities(t[1]));
      sharedStrings.push(tParts.join(""));
    }
  }

  const sheetBytes = entries["xl/worksheets/sheet1.xml"];
  if (!sheetBytes) throw new Error("XLSX archive is missing xl/worksheets/sheet1.xml.");
  const sheetXml = strFromU8(sheetBytes);

  const matrix: string[][] = [];
  for (const rowMatch of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const rowArr: string[] = [];
    for (const cellMatch of rowMatch[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cellMatch[1];
      const body = cellMatch[2];
      const refMatch = attrs.match(/\br="([A-Z]+\d+)"/i);
      const typeMatch = attrs.match(/\bt="([^"]+)"/i);
      const colIdx = refMatch ? colRefToIndex(refMatch[1]) : rowArr.length;
      const cellType = typeMatch?.[1] ?? "n";

      let val = "";
      if (cellType === "inlineStr") {
        val = [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXmlEntities(t[1])).join("");
      } else {
        const vMatch = body.match(/<v>([\s\S]*?)<\/v>/);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1]) : "";
        val = cellType === "s" ? (sharedStrings[Number(rawVal)] ?? "") : rawVal;
      }
      while (rowArr.length <= colIdx) rowArr.push("");
      rowArr[colIdx] = val.trim();
    }
    if (rowArr.some((c) => c !== "")) matrix.push(rowArr);
  }
  return matrix;
}

export async function readTabularFile(filename = SAMPLE_SALES_FILENAME): Promise<{ headers: string[]; rows: Record<string, string | number>[] }> {
  ensureSampleSpreadsheet();
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "");
  const fullPath = resolve(ARTIFACTS_DIR, safeName);
  if (!fullPath.startsWith(ARTIFACTS_DIR) || !existsSync(fullPath)) {
    throw new Error(`File "${safeName}" was not found in workspace artifacts.`);
  }

  const ext = extname(safeName).toLowerCase();
  const matrix = ext === ".xlsx" ? parseXlsxBuffer(readFileSync(fullPath)) : parseCsvLines(readFileSync(fullPath, "utf8"));

  if (matrix.length < 2) throw new Error("Spreadsheet needs a header row and at least one data row.");
  const headers = matrix[0].map((h) => String(h).trim());
  const rows = matrix.slice(1).map((vals) => {
    const obj: Record<string, string | number> = {};
    headers.forEach((h, i) => {
      const raw = vals[i] ?? "";
      const cleanedNum = String(raw).replace(/[$,%\s]/g, "");
      const num = Number(cleanedNum);
      obj[h] = raw !== "" && !Number.isNaN(num) && /^-?\d+(\.\d+)?$/.test(cleanedNum) ? num : String(raw);
    });
    return obj;
  });
  return { headers, rows };
}

export interface SpreadsheetAnalysisResult {
  file: string;
  rowCount: number;
  headers: string[];
  numericSummary: Record<string, { sum: number; avg: number; min: number; max: number }>;
  totals: {
    leads: number;
    qualified: number;
    demoOrCounseling: number;
    enrolled: number;
    revenueUsd: number;
    acquisitionCostUsd: number;
    leadToQualifiedPct: number;
    qualifiedToDemoPct: number;
    demoToEnrolledPct: number;
    overallConversionPct: number;
    roas: number;
  };
  byProductLine: Array<{
    productLine: string;
    leads: number;
    qualified: number;
    enrolled: number;
    conversionPct: number;
    revenueUsd: number;
    costUsd: number;
    roas: number;
  }>;
  byChannel: Array<{
    channel: string;
    leads: number;
    enrolled: number;
    conversionPct: number;
    revenueUsd: number;
    cacUsd: number;
  }>;
  bottlenecks: string[];
  chartFiles: string[];
}

function numVal(row: Record<string, string | number>, keys: string[]): number {
  for (const k of keys) {
    const v = row[k];
    if (typeof v === "number" && !Number.isNaN(v)) return v;
  }
  return 0;
}

function strVal(row: Record<string, string | number>, keys: string[], fallback = "Other"): string {
  for (const k of keys) {
    const v = row[k];
    if (v !== undefined && String(v).trim() !== "") return String(v).trim();
  }
  return fallback;
}

export function generateSvgBarChart(title: string, items: Array<{ label: string; value: number; formatted: string }>, filename: string): string {
  const width = 680;
  const height = 90 + items.length * 42;
  const maxVal = Math.max(...items.map((i) => i.value), 1);
  const bars = items
    .map((item, idx) => {
      const y = 64 + idx * 42;
      const barW = Math.max(8, Math.round((item.value / maxVal) * 340));
      return [
        `<text x="16" y="${y + 18}" font-family="DM Sans, system-ui, sans-serif" font-size="13" fill="#0A0A0A">${escapeXml(item.label.slice(0, 26))}</text>`,
        `<rect x="210" y="${y + 4}" width="340" height="20" rx="4" fill="#F1F1F5" />`,
        `<rect x="210" y="${y + 4}" width="${barW}" height="20" rx="4" fill="#6366F1" />`,
        `<text x="562" y="${y + 18}" font-family="JetBrains Mono, monospace" font-size="12" fill="#0A0A0A">${escapeXml(item.formatted)}</text>`,
      ].join("\n");
    })
    .join("\n");

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" rx="12" fill="#FFFFFF" stroke="#E8E8EC" />`,
    `<text x="16" y="34" font-family="General Sans, DM Sans, system-ui, sans-serif" font-size="16" font-weight="700" fill="#0A0A0A">${escapeXml(title)}</text>`,
    bars,
    `</svg>`,
  ].join("\n");

  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, "");
  writeFileSync(join(/*turbopackIgnore: true*/ ARTIFACTS_DIR, safe), svg, "utf8");
  return safe;
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export async function analyzeSalesSpreadsheet(filename = SAMPLE_SALES_FILENAME): Promise<SpreadsheetAnalysisResult> {
  const { headers, rows } = await readTabularFile(filename);

  // Generic schema-adaptive numeric column summary (works for ANY business CSV/XLSX)
  const numericSummary: Record<string, { sum: number; avg: number; min: number; max: number }> = {};
  for (const h of headers) {
    const nums = rows.map((r) => r[h]).filter((v): v is number => typeof v === "number" && !Number.isNaN(v));
    if (nums.length > 0) {
      const sum = Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100;
      numericSummary[h] = {
        sum,
        avg: Math.round((sum / nums.length) * 100) / 100,
        min: Math.min(...nums),
        max: Math.max(...nums),
      };
    }
  }

  let leads = 0;
  let qualified = 0;
  let demo = 0;
  let enrolled = 0;
  let revenueUsd = 0;
  let costUsd = 0;

  const categoryFallback = headers.find((h) => rows.some((r) => typeof r[h] === "string")) ?? headers[0];
  const productMap = new Map<string, { leads: number; qualified: number; enrolled: number; revenueUsd: number; costUsd: number }>();
  const channelMap = new Map<string, { leads: number; enrolled: number; revenueUsd: number; costUsd: number }>();
  const dropReasons = new Map<string, number>();

  for (const r of rows) {
    const l = numVal(r, ["leads", "Leads", "top_funnel", "requests", "inquiries", "units"]);
    const q = numVal(r, ["qualified", "Qualified", "mql"]);
    const d = numVal(r, ["demo_or_counseling", "demo", "counseling", "sql"]);
    const e = numVal(r, ["enrolled", "closed_won", "conversions", "won", "orders", "deals"]);
    const rev = numVal(r, ["revenue_usd", "revenue", "Revenue", "amount", "mrr", "arr"]);
    const cost = numVal(r, ["acquisition_cost_usd", "cost", "spend", "expense"]);

    leads += l;
    qualified += q;
    demo += d;
    enrolled += e;
    revenueUsd += rev;
    costUsd += cost;

    const pl = strVal(r, ["product_line", "product", "Product", "category", "segment", categoryFallback], "General");
    const pm = productMap.get(pl) ?? { leads: 0, qualified: 0, enrolled: 0, revenueUsd: 0, costUsd: 0 };
    pm.leads += l;
    pm.qualified += q;
    pm.enrolled += e;
    pm.revenueUsd += rev;
    pm.costUsd += cost;
    productMap.set(pl, pm);

    const ch = strVal(r, ["channel", "Channel", "source", "region", categoryFallback], "Direct");
    const cm = channelMap.get(ch) ?? { leads: 0, enrolled: 0, revenueUsd: 0, costUsd: 0 };
    cm.leads += l;
    cm.enrolled += e;
    cm.revenueUsd += rev;
    cm.costUsd += cost;
    channelMap.set(ch, cm);

    const drop = strVal(r, ["drop_reason", "bottleneck", "reason", "status"], "");
    if (drop && l >= e) dropReasons.set(drop, (dropReasons.get(drop) ?? 0) + (l - e));
  }

  const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0);

  const byProductLine = [...productMap.entries()]
    .map(([productLine, v]) => ({
      productLine,
      leads: v.leads,
      qualified: v.qualified,
      enrolled: v.enrolled,
      conversionPct: pct(v.enrolled, v.leads),
      revenueUsd: Math.round(v.revenueUsd),
      costUsd: Math.round(v.costUsd),
      roas: v.costUsd > 0 ? Math.round((v.revenueUsd / v.costUsd) * 100) / 100 : 0,
    }))
    .sort((a, b) => b.revenueUsd - a.revenueUsd);

  const byChannel = [...channelMap.entries()]
    .map(([channel, v]) => ({
      channel,
      leads: v.leads,
      enrolled: v.enrolled,
      conversionPct: pct(v.enrolled, v.leads),
      revenueUsd: Math.round(v.revenueUsd),
      cacUsd: v.enrolled > 0 ? Math.round((v.costUsd / v.enrolled) * 100) / 100 : 0,
    }))
    .sort((a, b) => b.conversionPct - a.conversionPct);

  const l2q = pct(qualified, leads);
  const q2d = pct(demo, qualified);
  const d2e = pct(enrolled, demo);

  const bottlenecks: string[] = [];
  if (leads > 0 && qualified > 0) {
    const weakestStage = [
      { name: "Lead → Qualified", rate: l2q },
      ...(demo > 0 ? [{ name: "Qualified → Demo/Counseling", rate: q2d }] : []),
      ...(demo > 0 && enrolled > 0 ? [{ name: "Demo/Counseling → Enrolled", rate: d2e }] : []),
    ].sort((a, b) => a.rate - b.rate)[0];
    bottlenecks.push(`Biggest funnel drop-off is at "${weakestStage.name}" (${weakestStage.rate}% progression).`);
  }

  for (const p of byProductLine) {
    if (p.leads > 0 && p.conversionPct < 10) {
      bottlenecks.push(`${p.productLine} converts at only ${p.conversionPct}% (${p.enrolled}/${p.leads}).`);
    }
  }
  const topDrop = [...dropReasons.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topDrop) {
    bottlenecks.push(`Largest lost-volume driver: "${topDrop[0]}" (${topDrop[1]} unconverted items).`);
  }
  if (bottlenecks.length === 0) {
    const topMetric = Object.entries(numericSummary)[0];
    if (topMetric) {
      bottlenecks.push(`Analyzed ${rows.length} rows across ${headers.length} columns; primary metric "${topMetric[0]}" totals ${topMetric[1].sum}.`);
    }
  }

  const stamp = Date.now().toString(36);
  const chartFiles: string[] = [];

  if (leads > 0) {
    chartFiles.push(
      generateSvgBarChart(
        "Pipeline Funnel Progression",
        [
          { label: "Total Leads", value: leads, formatted: `${leads}` },
          { label: "Qualified", value: qualified, formatted: `${qualified} (${l2q}%)` },
          { label: "Demo / Counseling", value: demo, formatted: `${demo} (${q2d}%)` },
          { label: "Enrolled", value: enrolled, formatted: `${enrolled} (${d2e}%)` },
        ],
        `chart_funnel_${stamp}.svg`,
      ),
    );
  }

  if (byProductLine.some((p) => p.revenueUsd > 0)) {
    chartFiles.push(
      generateSvgBarChart(
        "Revenue by Segment (USD)",
        byProductLine.map((p) => ({ label: p.productLine, value: p.revenueUsd, formatted: `$${p.revenueUsd.toLocaleString()}` })),
        `chart_revenue_${stamp}.svg`,
      ),
    );
  } else {
    const firstNumKey = Object.keys(numericSummary)[0];
    if (firstNumKey) {
      chartFiles.push(
        generateSvgBarChart(
          `Breakdown of ${firstNumKey}`,
          rows.slice(0, 8).map((r, i) => ({
            label: String(r[categoryFallback] ?? `Row ${i + 1}`),
            value: Number(r[firstNumKey] ?? 0),
            formatted: String(r[firstNumKey] ?? 0),
          })),
          `chart_metric_${stamp}.svg`,
        ),
      );
    }
  }

  return {
    file: filename,
    rowCount: rows.length,
    headers,
    numericSummary,
    totals: {
      leads,
      qualified,
      demoOrCounseling: demo,
      enrolled,
      revenueUsd: Math.round(revenueUsd),
      acquisitionCostUsd: Math.round(costUsd),
      leadToQualifiedPct: l2q,
      qualifiedToDemoPct: q2d,
      demoToEnrolledPct: d2e,
      overallConversionPct: pct(enrolled, leads),
      roas: costUsd > 0 ? Math.round((revenueUsd / costUsd) * 100) / 100 : 0,
    },
    byProductLine,
    byChannel,
    bottlenecks,
    chartFiles,
  };
}

// Reusable Skills Ecosystem (Module F):
// 8+ domain skills persisted in SQLite and data/skills/*.md.
// Agents dynamically match and load relevant skills for each task.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SkillDefinition } from "@/lib/shared/types";
import { SKILLS_DIR } from "./config";
import { deleteSkillRow, listSkillRows, saveSkill } from "./db";

export const BUILTIN_SKILLS: Omit<SkillDefinition, "updatedAt">[] = [
  {
    id: "market-research",
    name: "Market Research",
    category: "Intelligence",
    description: "Primary & secondary market sizing, buyer pain points, demand drivers, and evidence-backed web citations.",
    triggers: ["market", "landscape", "industry", "trends", "audience", "research", "demand", "meetuniversity"],
    recommendedTools: ["web_search", "read_page", "web_fetch"],
    instructions: [
      "1. Define clear research questions (segments, pricing tiers, buyer triggers, distribution channels).",
      "2. Gather verifiable evidence from live web search/pages and always cite exact URLs.",
      "3. Distinguish verified facts from estimates or assumptions; flag conflicting sources.",
    ].join("\n"),
    outputFormat: "Executive summary + bulleted findings with clickable citations + open gaps.",
    builtIn: true,
  },
  {
    id: "competitor-analysis",
    name: "Competitor Analysis",
    category: "Strategy",
    description: "Structured benchmarking of direct and indirect competitors across products, pricing, positioning, and whitespace.",
    triggers: ["competitor", "competitive", "benchmark", "comparison", "positioning", "pricing", "alternative", "rival"],
    recommendedTools: ["web_search", "read_page", "web_fetch"],
    instructions: [
      "1. Identify 4-6 direct and adjacent competitors in the target geography and category.",
      "2. Compare product lines, publicly listed pricing, target persona, core GTM positioning, and differentiators.",
      "3. Synthesize into a Markdown comparison table and concrete whitespace opportunities.",
    ].join("\n"),
    outputFormat: "Markdown comparison matrix + positioning gaps + prioritized strategic opportunities.",
    builtIn: true,
  },
  {
    id: "financial-modelling",
    name: "Financial Modelling",
    category: "Finance",
    description: "Unit economics, CAC/LTV, conversion funnel sensitivity, cohort math, and deterministic revenue projections.",
    triggers: ["financial", "revenue", "margin", "cac", "ltv", "roi", "budget", "forecast", "pricing", "unit economics"],
    recommendedTools: ["execute_typescript", "analyze_spreadsheet"],
    instructions: [
      "1. Never guess arithmetic—use deterministic code or spreadsheet calculations for every ratio and projection.",
      "2. Separate baseline assumptions from bull/base/conservative scenarios.",
      "3. Quantify revenue uplift per bottleneck fixed (conversion %, ASP, retention).",
    ].join("\n"),
    outputFormat: "Assumptions table + calculated metrics + sensitivity scenarios + quantified impact.",
    builtIn: true,
  },
  {
    id: "presentation-creation",
    name: "Presentation Creation",
    category: "Communication",
    description: "Executive slide decks, narrative arcs, speaker notes, and crisp boardroom-ready visual outlines.",
    triggers: ["presentation", "deck", "slides", "pitch", "keynote", "exec summary", "stakeholder"],
    recommendedTools: ["write_artifact", "memory_add"],
    instructions: [
      "1. Structure around a crisp pyramid narrative: Situation → Complication → Evidence → Recommendation → Next Steps.",
      "2. Limit each slide to one headline takeaway, 3-4 scannable bullets, and suggested chart/visual.",
      "3. Save deliverable deck markdown to workspace artifacts when helpful.",
    ].join("\n"),
    outputFormat: "Slide-by-slide Markdown deck (Title, Key Takeaway, Bullets, Visual Spec, Speaker Notes).",
    builtIn: true,
  },
  {
    id: "email-drafting",
    name: "Email Drafting",
    category: "Outreach",
    description: "High-converting lifecycle, partner, and campaign emails with subject line variants and explicit approval gating before sending.",
    triggers: ["email", "outreach", "campaign", "newsletter", "follow-up", "subject", "gmail", "draft"],
    recommendedTools: ["email_draft", "email_send", "memory_add"],
    instructions: [
      "1. Tailor hook, tone, and CTA strictly to the target persona (e.g., Class 11 students vs school counselors vs parents).",
      "2. Keep body concise, scannable, and value-first; include 2 subject line options.",
      "3. Use email_draft first; never execute external email_send without explicit human approval.",
    ].join("\n"),
    outputFormat: "Subject options + Preview text + Body copy + Primary CTA.",
    builtIn: true,
  },
  {
    id: "code-review",
    name: "Code Review",
    category: "Engineering",
    description: "Inspect GitHub repositories, diagnose architecture/security/reliability defects, and produce prioritized remediation plans.",
    triggers: ["github", "repo", "repository", "code", "bug", "pr", "architecture", "refactor", "security", "technical"],
    recommendedTools: ["github_inspect_repo", "github_read_file", "github_list_issues", "github_create_issue"],
    instructions: [
      "1. Inspect real repository files, package manifest, workflows, and open issues before making claims.",
      "2. Categorize findings by severity (Critical / High / Medium / Low) with exact file paths and evidence.",
      "3. Require human approval before opening issues, branches, or commits.",
    ].join("\n"),
    outputFormat: "Repo snapshot + Severity-ranked issues + Prioritized development plan + Proposed patches.",
    builtIn: true,
  },
  {
    id: "data-analysis",
    name: "Data Analysis",
    category: "Analytics",
    description: "Programmatic CSV/XLSX parsing, funnel bottleneck detection, segment breakdown, and data-backed SVG visualisations.",
    triggers: ["spreadsheet", "csv", "xlsx", "excel", "sales", "funnel", "conversion", "segment", "metrics", "chart", "data"],
    recommendedTools: ["analyze_spreadsheet", "generate_chart", "execute_typescript"],
    instructions: [
      "1. Always inspect raw dataset rows and compute exact totals, conversion rates, and drop-offs with analyze_spreadsheet.",
      "2. Slice performance by product line, channel, region, and lead stage.",
      "3. Generate SVG chart visualisations grounded in the computed numbers.",
    ].join("\n"),
    outputFormat: "KPI summary + Funnel & segment tables + Embedded SVG visualisations + Actionable recommendations.",
    builtIn: true,
  },
  {
    id: "lead-generation",
    name: "Lead Generation",
    category: "Growth",
    description: "Ideal Customer Profile (ICP) mapping, school/student/partner prospecting strategy, and qualification playbooks.",
    triggers: ["lead", "prospect", "pipeline", "gtm", "acquisition", "school partnership", "student", "campaign"],
    recommendedTools: ["web_search", "web_fetch", "write_artifact"],
    instructions: [
      "1. Define concrete ICP criteria (geography, institution tier, decision maker, buying triggers).",
      "2. Identify acquisition channels, lead magnets, and qualification scoring rules.",
      "3. Output structured prospect categories and outreach sequences.",
    ].join("\n"),
    outputFormat: "ICP scorecard + Channel playbook + Prospect matrix + Qualification rubric.",
    builtIn: true,
  },
];

function syncSkillMarkdown(skill: SkillDefinition) {
  const path = join(SKILLS_DIR, `${skill.id.replace(/[^a-z0-9-_]/gi, "")}.md`);
  const md = [
    `# ${skill.name}`,
    `Category: ${skill.category}`,
    `Triggers: ${skill.triggers.join(", ")}`,
    `Tools: ${skill.recommendedTools.join(", ")}`,
    "",
    skill.description,
    "",
    "## Execution Protocol",
    skill.instructions,
    "",
    "## Expected Output Format",
    skill.outputFormat,
    "",
  ].join("\n");
  writeFileSync(path, md, "utf8");
}

export async function ensureBuiltinSkills(): Promise<void> {
  const existing = await listSkillRows();
  const existingIds = new Set(existing.map((s) => s.id));
  const now = new Date().toISOString();
  for (const s of BUILTIN_SKILLS) {
    if (!existingIds.has(s.id)) {
      const full: SkillDefinition = { ...s, updatedAt: now };
      await saveSkill(full);
      syncSkillMarkdown(full);
    } else {
      const current = existing.find((x) => x.id === s.id)!;
      if (!existsSync(join(SKILLS_DIR, `${s.id}.md`))) syncSkillMarkdown(current);
    }
  }
}

export async function listSkills(): Promise<SkillDefinition[]> {
  await ensureBuiltinSkills();
  const rows = await listSkillRows();
  return rows.sort((a, b) => Number(b.builtIn) - Number(a.builtIn) || a.name.localeCompare(b.name));
}

export async function upsertSkill(input: Omit<SkillDefinition, "updatedAt">): Promise<SkillDefinition> {
  const skill: SkillDefinition = {
    ...input,
    id: input.id.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || `skill-${Date.now()}`,
    updatedAt: new Date().toISOString(),
  };
  await saveSkill(skill);
  syncSkillMarkdown(skill);
  return skill;
}

export async function removeSkill(id: string): Promise<void> {
  await deleteSkillRow(id);
}

/** Dynamically match the agent's assigned skills plus task-relevant skills from the prompt. */
export async function resolveDynamicSkills(promptText: string, assignedIds: string[] = []): Promise<SkillDefinition[]> {
  const all = await listSkills();
  const lower = promptText.toLowerCase();
  const selected = new Map<string, SkillDefinition>();

  for (const id of assignedIds) {
    const found = all.find((s) => s.id === id);
    if (found) selected.set(found.id, found);
  }
  for (const skill of all) {
    if (selected.has(skill.id)) continue;
    if (skill.triggers.some((t) => lower.includes(t.toLowerCase()))) {
      selected.set(skill.id, skill);
    }
  }
  return [...selected.values()].slice(0, 4);
}

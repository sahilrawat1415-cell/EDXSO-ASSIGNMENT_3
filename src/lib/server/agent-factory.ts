// Dynamic Agent Creation Factory (Module B):
// Generates complete, production-ready agents (name, role, persona, model, tools,
// skills, initial memory, permission level + limits, expected output format) from
// natural-language prompts and activates them immediately without source edits.
import { Agent } from "@mastra/core/agent";
import type { ApprovalMode, Bot, BotInput } from "@/lib/shared/types";
import { bestAvailableModelId, listModels, resolveExecutionModel } from "./models";
import { listSkills } from "./skills";
import { DEFAULT_CONTROLLED_POLICY } from "./security";
import { appendScopedMemory } from "./memory-files";
import { createBot } from "./service";

const FACTORY_COLORS = ["#6366F1", "#10B981", "#F59E0B", "#EC4899", "#0EA5E9", "#8B5CF6", "#14B8A6", "#EF4444"];

function extractJson(raw: string): Record<string, unknown> | null {
  const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const s = candidate.indexOf("{");
  const e = candidate.lastIndexOf("}");
  if (s === -1 || e <= s) return null;
  try {
    return JSON.parse(candidate.slice(s, e + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function generateAgentFromNaturalLanguage(
  prompt: string,
  options?: { createImmediately?: boolean; modelOverride?: string },
): Promise<{ draft: BotInput; initialMemory: string; bot?: Bot; simulated: boolean }> {
  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) throw new Error("Describe the agent you want to create.");

  const [allSkills, defaultModel, allModels] = await Promise.all([listSkills(), bestAvailableModelId(), listModels()]);
  const lower = cleanPrompt.toLowerCase();

  // Heuristic deterministic baseline extracted directly from NL prompt
  const matchedSkills = allSkills
    .filter((s) => s.triggers.some((t) => lower.includes(t)) || lower.includes(s.name.toLowerCase()))
    .map((s) => s.id);
  if (matchedSkills.length === 0) matchedSkills.push("market-research");

  const inferredApproval: ApprovalMode = /\bfull access\b/i.test(cleanPrompt)
    ? "full"
    : /\bcontrolled\b/i.test(cleanPrompt)
      ? "controlled"
      : "ask";

  const guessedNameMatch = cleanPrompt.match(/(?:named|called)\s+["']?([A-Z][a-zA-Z0-9-]{1,24})["']?/);
  let draft: BotInput = {
    name: guessedNameMatch?.[1] ?? "Specialist",
    title: cleanPrompt.split(/[.,;]/)[0].replace(/^create (?:an?|the)\s+/i, "").slice(0, 38) || "AI Specialist",
    description: cleanPrompt.slice(0, 190),
    instructions: `Act as an autonomous specialist fulfilling this mandate:\n${cleanPrompt}\n\nAlways verify facts using available tools, store durable user preferences and decisions in memory, and return well-structured outputs.`,
    emoji: "🤖",
    color: FACTORY_COLORS[Math.floor(Math.random() * FACTORY_COLORS.length)],
    model: options?.modelOverride || defaultModel,
    fallbackModels: allModels.filter((m) => m.live && m.id !== (options?.modelOverride || defaultModel)).slice(0, 2).map((m) => m.id),
    tools: {
      webSearch: /\b(research|web|search|competitor|market|lead|news)\b/i.test(cleanPrompt),
      memory: true,
      codeMode: /\b(math|model|calculat|financial|data|code|analy)\b/i.test(cleanPrompt),
      browser: /\b(browser|scrape|portal|click|navigate)\b/i.test(cleanPrompt),
      askUser: true,
      dataAnalysis: /\b(spreadsheet|csv|xlsx|excel|sales|data|chart|funnel|financial)\b/i.test(cleanPrompt),
      files: true,
    },
    skills: matchedSkills,
    connections: [
      ...( /\b(github|repo|code)\b/i.test(cleanPrompt) ? ["native:github"] : [] ),
      ...( /\b(email|gmail|outreach)\b/i.test(cleanPrompt) ? ["native:gmail"] : [] ),
      ...( /\b(slack)\b/i.test(cleanPrompt) ? ["native:slack"] : [] ),
      ...( /\b(notion)\b/i.test(cleanPrompt) ? ["native:notion"] : [] ),
    ],
    approval: inferredApproval,
    controlledPolicy: inferredApproval === "controlled" ? { ...DEFAULT_CONTROLLED_POLICY } : undefined,
    expectedOutputFormat: "Executive summary, structured tables/bullet evidence, sources, and recommended next actions.",
    pinned: false,
  };

  let initialMemory = `Created from prompt: "${cleanPrompt.slice(0, 160)}"`;
  let simulated = defaultModel === "mock/scripted";

  if (!simulated) {
    const tempBot: Bot = {
      ...draft,
      id: "factory-helper",
      handle: "factory",
      connections: draft.connections ?? [],
      skills: draft.skills ?? [],
      fallbackModels: draft.fallbackModels ?? [],
      createdAt: new Date().toISOString(),
    };
    const resolved = await resolveExecutionModel(tempBot, "balanced");
    simulated = resolved.simulated;

    if (!resolved.simulated) {
      try {
        const factoryAgent = new Agent({
          id: "agent-factory-builder",
          name: "Agent Factory",
          instructions: "Convert the user's natural-language agent request into a strict JSON agent specification. Return ONLY JSON.",
          model: resolved.mastraModel,
        });
        const skillIds = allSkills.map((s) => `${s.id} (${s.name})`).join(", ");
        const promptBody = [
          `User request: "${cleanPrompt}"`,
          `Available skill IDs: ${skillIds}`,
          `Return ONLY valid JSON with keys:`,
          `{
  "name": "Short 1-2 word name (e.g. Vega, Nova, Priya)",
  "title": "Concise 2-4 word role title",
  "description": "One-sentence summary for room routing",
  "instructions": "Detailed system instructions for this specialist (3-6 sentences)",
  "skills": ["skill-id"],
  "approval": "ask" | "controlled" | "full",
  "expectedOutputFormat": "Concrete expected output format",
  "initialMemory": "One initial durable note to seed into MEMORY.md",
  "tools": { "webSearch": true, "memory": true, "codeMode": false, "browser": false, "askUser": true, "dataAnalysis": false, "files": true }
}`,
        ].join("\n\n");

        const out = await Promise.race([
          factoryAgent.generate(promptBody),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Factory timeout")), 25_000)),
        ]);
        const json = extractJson(out.text);
        if (json) {
          const validSkillIds = new Set(allSkills.map((s) => s.id));
          const parsedSkills = Array.isArray(json.skills) ? json.skills.map(String).filter((id) => validSkillIds.has(id)) : [];
          const parsedApproval = json.approval === "full" || json.approval === "controlled" || json.approval === "ask" ? json.approval : draft.approval;
          const t = (json.tools ?? {}) as Record<string, unknown>;
          draft = {
            ...draft,
            name: typeof json.name === "string" && json.name.trim() ? json.name.trim().slice(0, 36) : draft.name,
            title: typeof json.title === "string" && json.title.trim() ? json.title.trim().slice(0, 40) : draft.title,
            description: typeof json.description === "string" && json.description.trim() ? json.description.trim().slice(0, 200) : draft.description,
            instructions: typeof json.instructions === "string" && json.instructions.trim() ? json.instructions.trim().slice(0, 6000) : draft.instructions,
            skills: parsedSkills.length ? parsedSkills : draft.skills,
            approval: parsedApproval,
            controlledPolicy: parsedApproval === "controlled" ? { ...DEFAULT_CONTROLLED_POLICY } : undefined,
            expectedOutputFormat:
              typeof json.expectedOutputFormat === "string" && json.expectedOutputFormat.trim()
                ? json.expectedOutputFormat.trim()
                : draft.expectedOutputFormat,
            tools: {
              webSearch: typeof t.webSearch === "boolean" ? t.webSearch : draft.tools.webSearch,
              memory: true,
              codeMode: typeof t.codeMode === "boolean" ? t.codeMode : draft.tools.codeMode,
              browser: typeof t.browser === "boolean" ? t.browser : draft.tools.browser,
              askUser: typeof t.askUser === "boolean" ? t.askUser : true,
              dataAnalysis: typeof t.dataAnalysis === "boolean" ? t.dataAnalysis : draft.tools.dataAnalysis,
              files: typeof t.files === "boolean" ? t.files : true,
            },
          };
          if (typeof json.initialMemory === "string" && json.initialMemory.trim()) {
            initialMemory = json.initialMemory.trim();
          }
        }
      } catch {
        // Keep clean heuristic draft if LLM call fails or times out
      }
    }
  }

  if (options?.createImmediately === false) {
    return { draft, initialMemory, simulated };
  }

  const bot = await createBot(draft);
  appendScopedMemory(`agent:${bot.id}`, initialMemory, "Mandate & Preferences", {
    by: "Agent Factory",
    why: "Dynamic NL creation",
  });
  return { draft, initialMemory, bot, simulated };
}

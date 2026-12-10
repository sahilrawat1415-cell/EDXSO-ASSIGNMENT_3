import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { resolve } from "node:path";

function stripWrappingQuotes(raw: string): string {
  const s = raw.trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

// Ensure keys written to .env (or parent workspace .env) take precedence over stale shell env vars during app runs.
if (!process.env.VITEST) {
  for (const candidate of [resolve(process.cwd(), ".env"), resolve(process.cwd(), "..", ".env")]) {
    if (!existsSync(/*turbopackIgnore: true*/ candidate)) continue;
    try {
      for (const raw of readFileSync(/*turbopackIgnore: true*/ candidate, "utf8").split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith("#") || !line.includes("=")) continue;
        const idx = line.indexOf("=");
        const k = line.slice(0, idx).trim();
        const v = stripWrappingQuotes(line.slice(idx + 1));
        if (k && v) process.env[k] = v;
      }
      if (process.env.GOOGLE_API_KEY && !process.env.GEMINI_API_KEY) {
        process.env.GEMINI_API_KEY = process.env.GOOGLE_API_KEY;
      }
    } catch {
      // Ignore unreadable .env file
    }
    break;
  }
}

// The data folder is chosen at runtime, so keep the bundler from tracing it.
export const DATA_DIR = resolve(/*turbopackIgnore: true*/ process.env.OPENCREWBOT_DATA_DIR || "./data");
export const WORKSPACES_DIR = resolve(DATA_DIR, "workspaces");
export const ROOMS_MEMORY_DIR = resolve(DATA_DIR, "rooms");
export const PROJECTS_MEMORY_DIR = resolve(DATA_DIR, "projects");
export const SKILLS_DIR = resolve(DATA_DIR, "skills");
export const ARTIFACTS_DIR = resolve(DATA_DIR, "artifacts");

for (const dir of [WORKSPACES_DIR, ROOMS_MEMORY_DIR, PROJECTS_MEMORY_DIR, SKILLS_DIR, ARTIFACTS_DIR]) {
  mkdirSync(dir, { recursive: true });
}

// Carry an existing database over once if migrating from older CrewRoom name.
const APP_DB_PATH = resolve(DATA_DIR, "opencrewbot.db");
const LEGACY_DB_PATH = resolve(DATA_DIR, "crewroom.db");
if (!existsSync(APP_DB_PATH) && existsSync(LEGACY_DB_PATH)) renameSync(LEGACY_DB_PATH, APP_DB_PATH);

export const APP_DB_URL = `file:${APP_DB_PATH}`;
export const MASTRA_DB_URL = `file:${resolve(DATA_DIR, "mastra.db")}`;

/** The single local owner every bot thread belongs to. */
export const OWNER_ID = "owner";

export function envKey(name: string): string | undefined {
  const val = process.env[name];
  if (!val) return undefined;
  const cleaned = stripWrappingQuotes(val);
  return cleaned ? cleaned : undefined;
}

export const keys = {
  nebius: () => Boolean(envKey("NEBIUS_API_KEY")),
  openai: () => Boolean(envKey("OPENAI_API_KEY")),
  anthropic: () => Boolean(envKey("ANTHROPIC_API_KEY")),
  google: () => Boolean(envKey("GEMINI_API_KEY") || envKey("GOOGLE_GENERATIVE_AI_API_KEY") || envKey("GOOGLE_API_KEY")),
  groq: () => Boolean(envKey("GROQ_API_KEY")),
  openrouter: () => Boolean(envKey("OPENROUTER_API_KEY")),
  tavily: () => Boolean(envKey("TAVILY_API_KEY")),
  jev: () => Boolean(envKey("TYPESAFE_API_KEY")),
  browserbase: () => Boolean(envKey("BROWSERBASE_API_KEY")),
  composio: () => Boolean(envKey("COMPOSIO_API_KEY")),
  github: () => Boolean(envKey("GITHUB_TOKEN") || envKey("GH_TOKEN")),
  slack: () => Boolean(envKey("SLACK_BOT_TOKEN") || envKey("SLACK_WEBHOOK_URL")),
  notion: () => Boolean(envKey("NOTION_API_KEY")),
  gmail: () => Boolean((envKey("GMAIL_USER") && envKey("GMAIL_APP_PASSWORD")) || envKey("SMTP_HOST")),
};

export const OLLAMA_BASE_URL = envKey("OLLAMA_BASE_URL") ?? "http://127.0.0.1:11434";

/** Synchronous fallback check; async getAppStatus() also includes Ollama & runtime DB settings. */
export const isMock = () =>
  !keys.nebius() && !keys.openai() && !keys.anthropic() && !keys.google() && !keys.groq() && !keys.openrouter() && !envKey("CUSTOM_LLM_BASE_URL");

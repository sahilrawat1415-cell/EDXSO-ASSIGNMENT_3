// Multi-Model Intelligence (Module J):
// Supports Nebius Token Factory, OpenAI, Anthropic, Google Gemini, Groq, OpenRouter,
// local Ollama endpoints, and custom OpenAI-compatible servers—plus task-based
// routing, ordered fallback models, and token/cost accounting.
import type {
  AppStatus,
  Bot,
  ModelOption,
  ProviderConfigPublic,
  ProviderId,
  TaskComplexity,
  TaskRoutingConfig,
} from "@/lib/shared/types";
import type { MastraModelConfig } from "@mastra/core/llm";
import { OLLAMA_BASE_URL, DATA_DIR, envKey, keys } from "./config";
import { getSetting, setSetting } from "./db";
import { createMockModel } from "./mock-model";

export const DEFAULT_MODEL = "MiniMaxAI/MiniMax-M3";

const KNOWN_PREFIXES = new Set(["nebius", "openai", "anthropic", "google", "groq", "openrouter", "ollama", "custom", "mock"]);

export interface StoredProviderSecrets {
  nebiusApiKey?: string;
  openaiApiKey?: string;
  anthropicApiKey?: string;
  googleApiKey?: string;
  groqApiKey?: string;
  openrouterApiKey?: string;
  ollamaBaseUrl?: string;
  customBaseUrl?: string;
  customApiKey?: string;
  customModelId?: string;
  tavilyApiKey?: string;
  githubToken?: string;
  slackToken?: string;
  slackWebhook?: string;
  notionApiKey?: string;
  gmailUser?: string;
  gmailAppPassword?: string;
  browserbaseApiKey?: string;
  composioApiKey?: string;
  typesafeApiKey?: string;
}

const SECRETS_KEY = "secrets.vault";
const ROUTING_KEY = "models.routing";

export async function getVaultSecrets(): Promise<StoredProviderSecrets> {
  return (await getSetting<StoredProviderSecrets>(SECRETS_KEY)) ?? {};
}

export async function updateVaultSecrets(patch: Partial<StoredProviderSecrets>): Promise<void> {
  const current = await getVaultSecrets();
  const next: StoredProviderSecrets = { ...current };
  for (const [k, v] of Object.entries(patch) as [keyof StoredProviderSecrets, string | undefined][]) {
    if (v === undefined) continue;
    const trimmed = v.trim();
    if (trimmed === "") delete next[k];
    else next[k] = trimmed;
  }
  await setSetting(SECRETS_KEY, next);
  g.__opencrewbotModels = undefined;
}

export async function getRoutingConfig(): Promise<TaskRoutingConfig> {
  return (
    (await getSetting<TaskRoutingConfig>(ROUTING_KEY)) ?? {
      enabled: true,
      fastModel: "",
      balancedModel: "",
      reasoningModel: "",
      codeModel: "",
      fallbackOrder: [],
    }
  );
}

export async function saveRoutingConfig(config: TaskRoutingConfig): Promise<void> {
  await setSetting(ROUTING_KEY, config);
}

type Row = [
  id: string,
  label: string,
  provider: string,
  context: number,
  tools: boolean,
  reasoning: boolean,
  vision: boolean,
  inPerM: number | null,
  outPerM: number | null,
  tier: "fast" | "balanced" | "reasoning" | "code",
];

const STATIC_CATALOG: Row[] = [
  // OpenAI
  ["openai/gpt-4o-mini", "GPT-4o mini", "openai", 128000, true, false, true, 0.15, 0.6, "fast"],
  ["openai/gpt-4o", "GPT-4o", "openai", 128000, true, false, true, 2.5, 10, "balanced"],
  ["openai/gpt-4.1", "GPT-4.1", "openai", 1047576, true, true, true, 2, 8, "code"],
  ["openai/o3-mini", "o3 mini", "openai", 200000, true, true, false, 1.1, 4.4, "reasoning"],
  // Anthropic
  ["anthropic/claude-3-5-haiku-latest", "Claude 3.5 Haiku", "anthropic", 200000, true, false, true, 0.8, 4, "fast"],
  ["anthropic/claude-sonnet-4-5", "Claude Sonnet 4.5", "anthropic", 200000, true, true, true, 3, 15, "balanced"],
  ["anthropic/claude-opus-4-1", "Claude Opus 4.1", "anthropic", 200000, true, true, true, 15, 75, "reasoning"],
  // Google Gemini
  ["google/gemini-3.5-flash-lite", "Gemini 3.5 Flash Lite", "google", 1048576, true, true, true, 0.075, 0.3, "fast"],
  ["google/gemini-3-flash-preview", "Gemini 3 Flash Preview", "google", 1048576, true, true, true, 0.15, 0.6, "balanced"],
  ["google/gemini-3.1-pro-preview", "Gemini 3.1 Pro Preview", "google", 1048576, true, true, true, 1.25, 10, "reasoning"],
  ["google/gemini-2.5-flash", "Gemini 2.5 Flash", "google", 1048576, true, true, true, 0.15, 0.6, "fast"],
  ["google/gemini-2.5-pro", "Gemini 2.5 Pro", "google", 1048576, true, true, true, 1.25, 10, "reasoning"],
  // Groq (Ultra-fast Cloud Inference)
  ["groq/qwen/qwen3.8-27b", "Groq · Qwen3.8 27B", "groq", 131072, true, true, false, 0.25, 0.75, "balanced"],
  ["groq/llama-3.3-70b-versatile", "Groq · Llama 3.3 70B Versatile", "groq", 131072, true, true, false, 0.59, 0.79, "balanced"],
  ["groq/llama-3.1-8b-instant", "Groq · Llama 3.1 8B Instant", "groq", 131072, true, false, false, 0.05, 0.08, "fast"],
  ["groq/openai/gpt-oss-120b", "Groq · GPT-OSS 120B", "groq", 131072, true, true, false, 0.15, 0.75, "reasoning"],
  ["groq/openai/gpt-oss-20b", "Groq · GPT-OSS 20B", "groq", 131072, true, true, false, 0.075, 0.3, "fast"],
  // OpenRouter
  ["openrouter/openai/gpt-4o-mini", "OpenRouter · GPT-4o mini", "openrouter", 128000, true, false, true, 0.15, 0.6, "fast"],
  ["openrouter/anthropic/claude-3.5-sonnet", "OpenRouter · Claude 3.5 Sonnet", "openrouter", 200000, true, true, true, 3, 15, "reasoning"],
  // Nebius Token Factory (legacy OpenCrewBot defaults)
  ["MiniMaxAI/MiniMax-M3", "MiniMax M3", "nebius", 1048576, true, true, false, 0.3, 1.2, "balanced"],
  ["deepseek-ai/DeepSeek-V4-Flash-0731", "DeepSeek V4 Flash", "nebius", 1024000, true, true, false, 0.14, 0.28, "fast"],
  ["deepseek-ai/DeepSeek-V4-Pro", "DeepSeek V4 Pro", "nebius", 1048576, true, true, false, 1.75, 3.5, "reasoning"],
  ["Qwen/Qwen3.5-397B-A17B", "Qwen3.5 397B", "nebius", 262144, true, true, false, 0.6, 3.6, "reasoning"],
  ["moonshotai/Kimi-K2.7-Code", "Kimi K2.7 Code", "nebius", 262144, true, true, false, 0.95, 4, "code"],
  ["nvidia/Nemotron-3_5-Lightning", "Nemotron 3.5 Lightning", "nebius", 1048576, true, true, false, 0.06, 0.24, "fast"],
  // Explicit Mock option
  ["mock/scripted", "Scripted Mock Model (Offline)", "mock", 128000, true, false, false, 0, 0, "fast"],
];

function toModelOption([id, label, provider, context, tools, reasoning, vision, inputPerM, outputPerM, tier]: Row, live = false): ModelOption {
  return { id, label, provider, context, tools, reasoning, vision, inputPerM, outputPerM, live, local: provider === "ollama", tier };
}

const staticOptions = STATIC_CATALOG.map((r) => toModelOption(r));

const g = globalThis as unknown as {
  __opencrewbotModels?: { at: number; options: ModelOption[] };
  __opencrewbotOllama?: { at: number; running: boolean; models: ModelOption[] };
  __opencrewbotGroq?: { at: number; keyHash: string; ids: Set<string>; models: ModelOption[] };
};

export function providerOfModel(modelId: string): ProviderId {
  if (modelId === "mock" || modelId.startsWith("mock/")) return "mock";
  const prefix = modelId.split("/")[0];
  if (KNOWN_PREFIXES.has(prefix)) return prefix as ProviderId;
  return "nebius";
}

export async function discoverOllama(force = false): Promise<{ running: boolean; models: ModelOption[]; baseUrl: string }> {
  const vault = await getVaultSecrets();
  const baseUrl = (vault.ollamaBaseUrl || OLLAMA_BASE_URL).replace(/\/+$/, "");
  const cached = g.__opencrewbotOllama;
  if (!force && cached && Date.now() - cached.at < 8_000) {
    return { running: cached.running, models: cached.models, baseUrl };
  }
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) {
      g.__opencrewbotOllama = { at: Date.now(), running: false, models: [] };
      return { running: false, models: [], baseUrl };
    }
    const json = (await res.json()) as { models?: Array<{ name: string; details?: { parameter_size?: string } }> };
    const models: ModelOption[] = (json.models ?? []).map((m) => ({
      id: `ollama/${m.name}`,
      label: `Ollama · ${m.name}`,
      provider: "ollama",
      context: 32768,
      tools: true,
      reasoning: m.name.includes("qwen3") || m.name.includes("deepseek-r1"),
      vision: m.name.includes("llava") || m.name.includes("vl"),
      inputPerM: 0,
      outputPerM: 0,
      live: true,
      local: true,
      tier: "balanced",
    }));
    g.__opencrewbotOllama = { at: Date.now(), running: true, models };
    return { running: true, models, baseUrl };
  } catch {
    g.__opencrewbotOllama = { at: Date.now(), running: false, models: [] };
    return { running: false, models: [], baseUrl };
  }
}

async function fetchNebiusLive(apiKey: string): Promise<ModelOption[]> {
  try {
    const res = await fetch("https://api.tokenfactory.nebius.com/v1/models?verbose=true", {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: Array<{
        id: string;
        name?: string;
        context_length?: number;
        architecture?: { modality?: string };
        pricing?: { prompt?: string; completion?: string };
        supported_features?: string[] | null;
        status?: string | null;
      }>;
    };
    const perM = (v?: string) => (v === undefined ? null : Math.round(Number(v) * 1e6 * 10_000) / 10_000);
    const out: ModelOption[] = [];
    for (const m of json.data ?? []) {
      const modality = m.architecture?.modality ?? "text->text";
      if (!modality.endsWith("->text") || (m.status && m.status !== "active")) continue;
      const features = m.supported_features ? new Set(m.supported_features.map((f) => f.toLowerCase())) : null;
      out.push({
        id: m.id,
        label: m.name ?? m.id.split("/").pop() ?? m.id,
        provider: "nebius",
        context: m.context_length ?? 128000,
        tools: features ? features.has("tools") : true,
        reasoning: features ? features.has("reasoning") : false,
        vision: modality.includes("image"),
        inputPerM: perM(m.pricing?.prompt),
        outputPerM: perM(m.pricing?.completion),
        live: true,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchGroqLive(apiKey: string, force = false): Promise<{ ids: Set<string>; models: ModelOption[] }> {
  const keyHash = `${apiKey.slice(0, 6)}:${apiKey.length}`;
  const cached = g.__opencrewbotGroq;
  if (!force && cached && cached.keyHash === keyHash && Date.now() - cached.at < 60_000) {
    return { ids: cached.ids, models: cached.models };
  }
  try {
    const res = await fetch("https://api.groq.com/openai/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}`, "User-Agent": "OpenCrewBot/2.0" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { ids: new Set(), models: [] };
    const json = (await res.json()) as {
      data?: Array<{ id: string; context_window?: number; active?: boolean }>;
    };
    const ids = new Set<string>();
    const models: ModelOption[] = [];
    for (const m of json.data ?? []) {
      if (m.active === false) continue;
      if (/whisper|orpheus|prompt-guard|safeguard|allam|tts/i.test(m.id)) continue;
      const fullId = `groq/${m.id}`;
      ids.add(fullId);
      const staticHit = staticOptions.find((s) => s.id === fullId);
      models.push(
        staticHit
          ? { ...staticHit, context: m.context_window ?? staticHit.context, live: true }
          : {
              id: fullId,
              label: `Groq · ${m.id}`,
              provider: "groq",
              context: m.context_window ?? 131072,
              tools: true,
              reasoning: /qwen3|r1|oss-120b/i.test(m.id),
              vision: /vision|vl/i.test(m.id),
              inputPerM: null,
              outputPerM: null,
              live: true,
              tier: /8b|instant|20b/i.test(m.id) ? "fast" : "balanced",
            },
      );
    }
    g.__opencrewbotGroq = { at: Date.now(), keyHash, ids, models };
    return { ids, models };
  } catch {
    return { ids: new Set(), models: [] };
  }
}

export async function resolveCredentials() {
  const vault = await getVaultSecrets();
  const ollama = await discoverOllama();
  return {
    nebius: vault.nebiusApiKey || envKey("NEBIUS_API_KEY"),
    openai: vault.openaiApiKey || envKey("OPENAI_API_KEY"),
    anthropic: vault.anthropicApiKey || envKey("ANTHROPIC_API_KEY"),
    google: vault.googleApiKey || envKey("GEMINI_API_KEY") || envKey("GOOGLE_GENERATIVE_AI_API_KEY") || envKey("GOOGLE_API_KEY"),
    groq: vault.groqApiKey || envKey("GROQ_API_KEY"),
    openrouter: vault.openrouterApiKey || envKey("OPENROUTER_API_KEY"),
    customBaseUrl: vault.customBaseUrl || envKey("CUSTOM_LLM_BASE_URL"),
    customApiKey: vault.customApiKey || envKey("CUSTOM_LLM_API_KEY"),
    customModelId: vault.customModelId || envKey("CUSTOM_LLM_MODEL"),
    ollama,
    vault,
  };
}

export async function providerStatusList(): Promise<ProviderConfigPublic[]> {
  const creds = await resolveCredentials();
  const vault = creds.vault;
  return [
    {
      id: "nebius",
      name: "Nebius Token Factory",
      configured: Boolean(creds.nebius),
      source: vault.nebiusApiKey ? "settings" : envKey("NEBIUS_API_KEY") ? "env" : "none",
      defaultModel: "MiniMaxAI/MiniMax-M3",
    },
    {
      id: "openai",
      name: "OpenAI",
      configured: Boolean(creds.openai),
      source: vault.openaiApiKey ? "settings" : envKey("OPENAI_API_KEY") ? "env" : "none",
      defaultModel: "openai/gpt-4o-mini",
    },
    {
      id: "anthropic",
      name: "Anthropic",
      configured: Boolean(creds.anthropic),
      source: vault.anthropicApiKey ? "settings" : envKey("ANTHROPIC_API_KEY") ? "env" : "none",
      defaultModel: "anthropic/claude-sonnet-4-5",
    },
    {
      id: "google",
      name: "Google Gemini",
      configured: Boolean(creds.google),
      source: vault.googleApiKey
        ? "settings"
        : envKey("GEMINI_API_KEY") || envKey("GOOGLE_GENERATIVE_AI_API_KEY") || envKey("GOOGLE_API_KEY")
          ? "env"
          : "none",
      defaultModel: "google/gemini-3.5-flash-lite",
    },
    {
      id: "groq",
      name: "Groq",
      configured: Boolean(creds.groq),
      source: vault.groqApiKey ? "settings" : envKey("GROQ_API_KEY") ? "env" : "none",
      baseUrl: "https://api.groq.com/openai/v1",
      defaultModel: "groq/qwen/qwen3.8-27b",
    },
    {
      id: "openrouter",
      name: "OpenRouter",
      configured: Boolean(creds.openrouter),
      source: vault.openrouterApiKey ? "settings" : envKey("OPENROUTER_API_KEY") ? "env" : "none",
      defaultModel: "openrouter/anthropic/claude-3.5-sonnet",
    },
    {
      id: "ollama",
      name: "Ollama (Local)",
      configured: creds.ollama.running && creds.ollama.models.length > 0,
      source: creds.ollama.running ? "local" : "none",
      baseUrl: creds.ollama.baseUrl,
      defaultModel: creds.ollama.models[0]?.id,
    },
    {
      id: "custom",
      name: "Custom OpenAI-Compatible",
      configured: Boolean(creds.customBaseUrl),
      source: vault.customBaseUrl ? "settings" : envKey("CUSTOM_LLM_BASE_URL") ? "env" : "none",
      baseUrl: creds.customBaseUrl,
      defaultModel: creds.customModelId ? `custom/${creds.customModelId}` : undefined,
    },
  ];
}

export async function getAppStatus(): Promise<AppStatus> {
  const creds = await resolveCredentials();
  const providers = await providerStatusList();
  const anyLiveProvider = providers.some((p) => p.configured);
  const v = creds.vault;
  return {
    mock: !anyLiveProvider,
    ollamaRunning: creds.ollama.running,
    keys: {
      nebius: Boolean(creds.nebius),
      openai: Boolean(creds.openai),
      anthropic: Boolean(creds.anthropic),
      google: Boolean(creds.google),
      groq: Boolean(creds.groq),
      openrouter: Boolean(creds.openrouter),
      tavily: Boolean(v.tavilyApiKey || keys.tavily()),
      jev: Boolean(v.typesafeApiKey || keys.jev()),
      browserbase: Boolean(v.browserbaseApiKey || keys.browserbase()),
      composio: Boolean(v.composioApiKey || keys.composio()),
      github: Boolean(v.githubToken || keys.github()),
      slack: Boolean(v.slackToken || v.slackWebhook || keys.slack()),
      notion: Boolean(v.notionApiKey || keys.notion()),
      gmail: Boolean((v.gmailUser && v.gmailAppPassword) || keys.gmail()),
    },
    providers,
    dataDir: DATA_DIR,
  };
}

/** Return the merged model catalog across configured cloud providers, local Ollama, and built-in options. */
export async function listModels(fresh = false): Promise<ModelOption[]> {
  const cached = g.__opencrewbotModels;
  if (!fresh && cached && Date.now() - cached.at < 60_000) return cached.options;
  const creds = await resolveCredentials();
  const [ollama, nebiusLive, groqLive] = await Promise.all([
    discoverOllama(fresh),
    creds.nebius ? fetchNebiusLive(creds.nebius) : Promise.resolve([]),
    creds.groq ? fetchGroqLive(creds.groq, fresh) : Promise.resolve({ ids: new Set<string>(), models: [] as ModelOption[] }),
  ]);

  const liveMap = new Map<string, ModelOption>();
  for (const m of nebiusLive) liveMap.set(m.id, m);
  for (const m of groqLive.models) liveMap.set(m.id, m);
  for (const m of ollama.models) liveMap.set(m.id, m);

  if (creds.customBaseUrl && creds.customModelId) {
    liveMap.set(`custom/${creds.customModelId}`, {
      id: `custom/${creds.customModelId}`,
      label: `Custom · ${creds.customModelId}`,
      provider: "custom",
      context: 128000,
      tools: true,
      reasoning: false,
      vision: false,
      inputPerM: 0,
      outputPerM: 0,
      live: true,
      local: creds.customBaseUrl.includes("127.0.0.1") || creds.customBaseUrl.includes("localhost"),
    });
  }

  for (const base of staticOptions) {
    if (liveMap.has(base.id)) continue;
    const prov = providerOfModel(base.id);
    const live =
      (prov === "openai" && Boolean(creds.openai)) ||
      (prov === "anthropic" && Boolean(creds.anthropic)) ||
      (prov === "google" && Boolean(creds.google)) ||
      (prov === "groq" && Boolean(creds.groq) && (groqLive.ids.size === 0 || groqLive.ids.has(base.id))) ||
      (prov === "openrouter" && Boolean(creds.openrouter)) ||
      (prov === "nebius" && Boolean(creds.nebius));
    liveMap.set(base.id, { ...base, live });
  }

  const options = [...liveMap.values()].sort((a, b) => Number(b.live) - Number(a.live) || a.provider.localeCompare(b.provider) || a.label.localeCompare(b.label));
  g.__opencrewbotModels = { at: Date.now(), options };
  return options;
}

export async function findModel(id: string): Promise<ModelOption | undefined> {
  return (await listModels()).find((m) => m.id === id) ?? staticOptions.find((m) => m.id === id);
}

export function costUsd(model: ModelOption | undefined, input: number, output: number): number | null {
  if (!model || model.inputPerM === null || model.outputPerM === null) return null;
  return (input * model.inputPerM + output * model.outputPerM) / 1e6;
}

async function preferredGroqModelId(apiKey: string): Promise<string> {
  const groqLive = await fetchGroqLive(apiKey);
  if (groqLive.ids.size === 0) return "groq/qwen/qwen3.8-27b";
  if (groqLive.ids.has("groq/qwen/qwen3.8-27b")) return "groq/qwen/qwen3.8-27b";
  if (groqLive.ids.has("groq/llama-3.3-70b-versatile")) return "groq/llama-3.3-70b-versatile";
  const toolSafe = groqLive.models.find((m) => !/gpt-oss/i.test(m.id));
  return toolSafe?.id ?? groqLive.models[0]?.id ?? "groq/qwen/qwen3.8-27b";
}

/** Pick the active live default model across configured providers (falling back to Ollama or mock). */
export async function bestAvailableModelId(): Promise<string> {
  const creds = await resolveCredentials();
  if (creds.openai) return "openai/gpt-4o-mini";
  if (creds.anthropic) return "anthropic/claude-sonnet-4-5";
  if (creds.google) return "google/gemini-3.5-flash-lite";
  if (creds.groq) return preferredGroqModelId(creds.groq);
  if (creds.openrouter) return "openrouter/anthropic/claude-3.5-sonnet";
  if (creds.nebius) return "MiniMaxAI/MiniMax-M3";
  if (creds.ollama.running && creds.ollama.models.length > 0) return creds.ollama.models[0].id;
  if (creds.customBaseUrl && creds.customModelId) return `custom/${creds.customModelId}`;
  return "mock/scripted";
}

/** Return ordered cross-provider fallback model IDs for automatic failover on 429/404/transient errors. */
export async function listFallbackModelIds(excludeModelId: string, complexity: TaskComplexity = "balanced"): Promise<string[]> {
  const [creds, routing] = await Promise.all([resolveCredentials(), getRoutingConfig()]);
  const candidates: string[] = [...(routing.fallbackOrder ?? [])];
  const groqModel = creds.groq ? await preferredGroqModelId(creds.groq) : undefined;
  const googlePrimary = creds.google ? "google/gemini-3.5-flash-lite" : undefined;
  const googleSecondary = creds.google ? "google/gemini-3-flash-preview" : undefined;

  if (complexity === "fast") {
    if (groqModel) candidates.push(groqModel);
    if (googlePrimary) candidates.push(googlePrimary);
  } else {
    if (googlePrimary) candidates.push(googlePrimary);
    if (groqModel) candidates.push(groqModel);
    if (googleSecondary) candidates.push(googleSecondary);
  }
  if (creds.openai) candidates.push("openai/gpt-4o-mini");
  if (creds.anthropic) candidates.push("anthropic/claude-sonnet-4-5");
  if (creds.openrouter) candidates.push("openrouter/anthropic/claude-3.5-sonnet");
  if (creds.nebius) candidates.push("MiniMaxAI/MiniMax-M3");
  if (creds.ollama.running && creds.ollama.models.length > 0) candidates.push(creds.ollama.models[0].id);

  return [...new Set(candidates.filter((id) => id && id !== excludeModelId))];
}

/** Check whether a bot's saved model is active & reliable for boot auto-upgrade decisions. */
export async function isSavedBotModelHealthy(modelId: string): Promise<boolean> {
  if (!(await isModelConfigured(modelId))) return false;
  if (modelId === "google/gemini-2.5-flash" || modelId === "google/gemini-2.5-pro") return false;
  const creds = await resolveCredentials();
  if (providerOfModel(modelId) === "groq" && creds.groq) {
    const live = await fetchGroqLive(creds.groq);
    if (live.ids.size > 0 && (!live.ids.has(modelId) || /gpt-oss/i.test(modelId))) return false;
  }
  return true;
}

export async function isModelConfigured(modelId: string): Promise<boolean> {
  const prov = providerOfModel(modelId);
  if (prov === "mock") return false;
  const creds = await resolveCredentials();
  if (prov === "nebius") return Boolean(creds.nebius);
  if (prov === "openai") return Boolean(creds.openai);
  if (prov === "anthropic") return Boolean(creds.anthropic);
  if (prov === "google") return Boolean(creds.google);
  if (prov === "groq") return Boolean(creds.groq);
  if (prov === "openrouter") return Boolean(creds.openrouter);
  if (prov === "ollama") return creds.ollama.running && creds.ollama.models.length > 0;
  if (prov === "custom") return Boolean(creds.customBaseUrl);
  return false;
}

/** Resolve a requested model + fallback chain + task complexity into a runnable Mastra model config. */
export async function resolveExecutionModel(
  bot: Bot,
  complexity: TaskComplexity = "balanced",
  respectRequestedModel = false,
): Promise<{ modelId: string; mastraModel: MastraModelConfig; simulated: boolean }> {
  if (bot.model === "mock/scripted" || bot.model === "mock") {
    return {
      modelId: "mock/scripted",
      mastraModel: createMockModel(bot.name) as unknown as MastraModelConfig,
      simulated: true,
    };
  }
  const creds = await resolveCredentials();
  const routing = await getRoutingConfig();
  const candidates: string[] = [];

  if (routing.enabled && !respectRequestedModel) {
    const tierPick =
      complexity === "fast"
        ? routing.fastModel
        : complexity === "reasoning"
          ? routing.reasoningModel
          : complexity === "code"
            ? routing.codeModel
            : routing.balancedModel;
    if (tierPick) {
      candidates.push(tierPick);
    } else if (creds.google && creds.groq && !bot.model.startsWith("ollama/")) {
      // Route lightweight/zero-tool tasks to high-RPM Groq while reserving Gemini for multi-tool/reasoning accuracy
      if (complexity === "fast") {
        candidates.push(await preferredGroqModelId(creds.groq));
      } else {
        candidates.push("google/gemini-3.5-flash-lite");
      }
    }
  }
  if (providerOfModel(bot.model) === "groq" && creds.groq) {
    const groqLive = await fetchGroqLive(creds.groq);
    if (groqLive.ids.size === 0 || groqLive.ids.has(bot.model)) {
      candidates.push(bot.model);
    }
  } else {
    candidates.push(bot.model);
  }
  candidates.push(...(bot.fallbackModels ?? []), ...(routing.fallbackOrder ?? []));
  const liveDefault = await bestAvailableModelId();
  if (liveDefault !== "mock/scripted") candidates.push(liveDefault);

  for (const rawId of [...new Set(candidates.filter(Boolean))]) {
    if (rawId === "mock/scripted" || rawId === "mock") continue;
    if (!(await isModelConfigured(rawId))) continue;
    const prov = providerOfModel(rawId);

    if (prov === "ollama") {
      const modelName = rawId.replace(/^ollama\//, "");
      const hasExact = creds.ollama.models.some((m) => m.id === rawId);
      const targetName = hasExact ? modelName : creds.ollama.models[0]?.id.replace(/^ollama\//, "") || modelName;
      return {
        modelId: `ollama/${targetName}`,
        mastraModel: {
          providerId: "ollama",
          modelId: targetName,
          url: `${creds.ollama.baseUrl}/v1`,
          apiKey: "ollama",
        },
        simulated: false,
      };
    }

    if (prov === "custom" && creds.customBaseUrl) {
      const modelName = rawId.replace(/^custom\//, "");
      return {
        modelId: `custom/${modelName}`,
        mastraModel: {
          providerId: "custom",
          modelId: modelName,
          url: creds.customBaseUrl.replace(/\/+$/, ""),
          apiKey: creds.customApiKey || "custom",
        },
        simulated: false,
      };
    }

    if (prov === "nebius" && creds.nebius) {
      const id = rawId.startsWith("nebius/") ? rawId : `nebius/${rawId}`;
      return { modelId: rawId, mastraModel: { id: id as `${string}/${string}`, apiKey: creds.nebius }, simulated: false };
    }
    if (prov === "openai" && creds.openai) {
      return { modelId: rawId, mastraModel: { id: rawId as `${string}/${string}`, apiKey: creds.openai }, simulated: false };
    }
    if (prov === "anthropic" && creds.anthropic) {
      return { modelId: rawId, mastraModel: { id: rawId as `${string}/${string}`, apiKey: creds.anthropic }, simulated: false };
    }
    if (prov === "google" && creds.google) {
      return { modelId: rawId, mastraModel: { id: rawId as `${string}/${string}`, apiKey: creds.google }, simulated: false };
    }
    if (prov === "groq" && creds.groq) {
      return {
        modelId: rawId,
        mastraModel: {
          providerId: "groq",
          modelId: rawId.replace(/^groq\//, ""),
          url: "https://api.groq.com/openai/v1",
          apiKey: creds.groq,
        },
        simulated: false,
      };
    }
    if (prov === "openrouter" && creds.openrouter) {
      return { modelId: rawId, mastraModel: { id: rawId as `${string}/${string}`, apiKey: creds.openrouter }, simulated: false };
    }
  }

  return {
    modelId: "mock/scripted",
    mastraModel: createMockModel(bot.name) as unknown as MastraModelConfig,
    simulated: true,
  };
}

// Scripted offline fallback model used ONLY when no live provider (cloud API key or local Ollama) is available.
// Implements both doStream (interactive chats) and doGenerate (autonomous DAG tasks).
// Every mock reply is explicitly labeled [SIMULATED MOCK].
import { MastraLanguageModelV2Mock } from "@mastra/core/test-utils/llm-mock";

type Part = Record<string, unknown>;
type PromptMessage = { role: string; content: unknown };

function lastUserText(prompt: PromptMessage[]): string {
  for (let i = prompt.length - 1; i >= 0; i--) {
    const m = prompt[i];
    if (m.role !== "user") continue;
    if (typeof m.content === "string") return m.content;
    if (Array.isArray(m.content)) {
      return m.content
        .filter((p: { type?: string }) => p.type === "text")
        .map((p: { text?: string }) => p.text ?? "")
        .join("\n");
    }
  }
  return "";
}

function streamOf(parts: Part[], delayMs = 10): ReadableStream<Part> {
  return new ReadableStream({
    async start(controller) {
      for (const part of parts) {
        controller.enqueue(part);
        if (part.type === "text-delta") await new Promise((r) => setTimeout(r, delayMs));
      }
      controller.close();
    },
  });
}

function textParts(text: string): Part[] {
  const words = text.match(/\S+\s*/g) ?? [text];
  return [
    { type: "text-start", id: "t" },
    ...words.map((delta) => ({ type: "text-delta", id: "t", delta })),
    { type: "text-end", id: "t" },
  ];
}

const usage = { inputTokens: 120, outputTokens: 55, totalTokens: 175 };

type MockDecision =
  | { kind: "text"; text: string }
  | { kind: "tool"; toolCallId: string; toolName: string; input: unknown };

function decideMockResponse(botName: string, prompt: PromptMessage[], tools: Set<string>): MockDecision {
  const last = prompt[prompt.length - 1];
  if (last?.role === "tool") {
    const output = (last.content as Array<{ output?: { value?: unknown } }>)?.[0]?.output;
    const value = output && typeof output === "object" && "value" in output ? output.value : output;
    const content = value && typeof value === "object" && "content" in value ? (value as { content: unknown }).content : value;
    const result = (typeof content === "string" ? content : JSON.stringify(content ?? "")).slice(0, 320);
    return {
      kind: "text",
      text: `Tool result received:\n\`\`\`json\n${result}\n\`\`\`\n\n*[SIMULATED MOCK MODEL — Real tool executed locally]*`,
    };
  }

  const raw = lastUserText(prompt);
  const taskMatch = raw.match(/## Your Assigned Task \([^)]+\):\s*([^\n]+)\n([^\n#]+)/);
  const goalMatch = raw.match(/## Overall Workforce Goal\n([^\n#]+)/);
  const lines = raw.split("\n").filter(Boolean);
  const personLine = lines.filter((l) => l.startsWith("Person: ")).pop();
  const said = personLine
    ? personLine.slice("Person: ".length)
    : taskMatch
      ? `${taskMatch[1]} — ${taskMatch[2]}`
      : goalMatch
        ? goalMatch[1]
        : (lines.pop() ?? "");

  const call = (toolName: string, input: unknown): MockDecision => ({
    kind: "tool",
    toolCallId: `mock-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    toolName,
    input,
  });

  const remember = said.match(/remember (?:that )?(.+)/i);
  if (remember && tools.has("memory_add")) {
    return call("memory_add", { note: remember[1], section: "User Preferences", why: "Explicit user preference" });
  }
  if (/\b(spreadsheet|sales|csv|xlsx|funnel)\b/i.test(said) && tools.has("analyze_spreadsheet")) {
    return call("analyze_spreadsheet", { filename: "meetuniversity_sales_sample.csv" });
  }
  const repoMatch = said.match(/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)|\b([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\b/);
  if (/\b(github|repo|repository)\b/i.test(said) && repoMatch && tools.has("github_inspect_repo")) {
    return call("github_inspect_repo", { repo: repoMatch[1] || repoMatch[2] });
  }
  if (/\b(send email|email to)\b/i.test(said) && tools.has("email_send")) {
    const to = said.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/)?.[0] ?? "team@meetuniversity.com";
    return call("email_send", { to, subject: "MeetUniversity Follow-up", body: "Drafted by OpenCrewBot." });
  }
  if (/\bask me\b/i.test(said) && tools.has("ask_user")) {
    return call("ask_user", {
      question: "Do you want concise executive bullets or a full detailed memo?",
      options: [{ label: "Concise bullets" }, { label: "Full detailed memo" }],
    });
  }
  const search = said.match(/(?:search|look up|research|find)\s+(?:for\s+)?(.+)/i);
  if (search && tools.has("web_search")) {
    return call("web_search", { query: search[1].slice(0, 80), maxResults: 4 });
  }

  return {
    kind: "text",
    text:
      `**[SIMULATED MOCK MODE]** ${botName} processed: "${said.slice(0, 180)}"\n\n` +
      "Configure an LLM provider (or run Ollama locally) in **Models & Keys** for full live reasoning.",
  };
}

export function createMockModel(botName: string) {
  return new MastraLanguageModelV2Mock({
    provider: "mock",
    modelId: "mock/scripted",
    doGenerate: (async (options: { prompt: unknown; tools?: Array<{ name: string }> }) => {
      const decision = decideMockResponse(botName, options.prompt as PromptMessage[], new Set((options.tools ?? []).map((t) => t.name)));
      if (decision.kind === "tool") {
        return {
          rawCall: { rawPrompt: null, rawSettings: {} },
          finishReason: "tool-calls",
          usage,
          content: [{ type: "tool-call", toolCallId: decision.toolCallId, toolName: decision.toolName, input: JSON.stringify(decision.input) }],
          warnings: [],
        };
      }
      return {
        rawCall: { rawPrompt: null, rawSettings: {} },
        finishReason: "stop",
        usage,
        content: [{ type: "text", text: decision.text }],
        warnings: [],
      };
    }) as never,
    doStream: (async (options: { prompt: unknown; tools?: Array<{ name: string }> }) => {
      const decision = decideMockResponse(botName, options.prompt as PromptMessage[], new Set((options.tools ?? []).map((t) => t.name)));
      const start = [{ type: "stream-start", warnings: [] }];
      if (decision.kind === "tool") {
        return {
          stream: streamOf([
            ...start,
            { type: "tool-call", toolCallId: decision.toolCallId, toolName: decision.toolName, input: JSON.stringify(decision.input) },
            { type: "finish", finishReason: "tool-calls", usage },
          ]),
        };
      }
      return { stream: streamOf([...start, ...textParts(decision.text), { type: "finish", finishReason: "stop", usage }]) };
    }) as never,
  });
}

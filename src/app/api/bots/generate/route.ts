import { body, handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";
import { generateAgentFromNaturalLanguage } from "@/lib/server/agent-factory";

export async function POST(request: Request) {
  return handle(async () => {
    const { prompt, createImmediately = true, modelOverride } = await body<{
      prompt: string;
      createImmediately?: boolean;
      modelOverride?: string;
    }>(request);
    if (!prompt?.trim()) throw new InputError("Provide a natural-language description of the agent.");
    return generateAgentFromNaturalLanguage(prompt, { createImmediately, modelOverride });
  });
}

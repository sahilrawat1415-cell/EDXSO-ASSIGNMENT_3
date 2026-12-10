import { connection } from "next/server";
import { body, handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";
import {
  createScheduledWorkflow,
  executeScheduledWorkflow,
  listSchedulesAndRuns,
  removeSchedule,
  setScheduleEnabled,
} from "@/lib/server/scheduler";

export async function GET() {
  await connection();
  return handle(async () => listSchedulesAndRuns());
}

export async function POST(request: Request) {
  return handle(async () => {
    const payload = await body<{
      action?: "create" | "run_now";
      scheduleId?: string;
      name?: string;
      description?: string;
      targetConversationId?: string;
      prompt?: string;
      schedule?: string;
      enabled?: boolean;
    }>(request);

    if (payload.action === "run_now") {
      if (!payload.scheduleId) throw new InputError("scheduleId is required.");
      const run = await executeScheduledWorkflow(payload.scheduleId);
      return { run };
    }

    if (!payload.name?.trim() || !payload.targetConversationId || !payload.prompt?.trim()) {
      throw new InputError("name, targetConversationId, and prompt are required.");
    }
    const schedule = await createScheduledWorkflow({
      name: payload.name,
      description: payload.description,
      targetConversationId: payload.targetConversationId,
      prompt: payload.prompt,
      schedule: payload.schedule || "daily",
      enabled: payload.enabled ?? true,
    });
    return { schedule };
  });
}

export async function PATCH(request: Request) {
  return handle(async () => {
    const { id, enabled } = await body<{ id: string; enabled: boolean }>(request);
    if (!id) throw new InputError("Schedule id is required.");
    const schedule = await setScheduleEnabled(id, Boolean(enabled));
    return { schedule };
  });
}

export async function DELETE(request: Request) {
  return handle(async () => {
    const id = new URL(request.url).searchParams.get("id");
    if (!id) throw new InputError("Schedule id is required.");
    await removeSchedule(id);
  });
}

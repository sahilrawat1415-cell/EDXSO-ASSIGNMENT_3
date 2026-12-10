import { connection } from "next/server";
import { body, handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";
import { getWorkflowRun } from "@/lib/server/db";
import { cancelWorkflowRun, retryRunTask, runDagTasks } from "@/lib/server/executor";
import { interruptAndAdaptWorkflowRun } from "@/lib/server/orchestrator";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await ctx.params;
  return handle(async () => {
    const run = await getWorkflowRun(id);
    if (!run) throw new InputError("Workflow run not found.");
    return { run };
  });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(async () => {
    const { action, taskId, instruction } = await body<{
      action: "cancel" | "retry" | "interrupt" | "resume";
      taskId?: string;
      instruction?: string;
    }>(request);

    if (action === "cancel") return { run: await cancelWorkflowRun(id) };
    if (action === "retry") {
      if (!taskId) throw new InputError("taskId is required to retry.");
      const p = retryRunTask(id, taskId);
      void p.catch(() => {});
      return { run: await getWorkflowRun(id) };
    }
    if (action === "interrupt") {
      if (!instruction?.trim()) throw new InputError("Provide a new instruction to adapt the run.");
      const persisted = new Promise<Awaited<ReturnType<typeof getWorkflowRun>>>((resolvePersisted) => {
        const p = interruptAndAdaptWorkflowRun(id, instruction, { onPersisted: resolvePersisted });
        void p.catch(() => resolvePersisted(null));
      });
      const updated = await Promise.race([persisted, new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
      return { run: updated ?? (await getWorkflowRun(id)) };
    }
    if (action === "resume") {
      const existing = await getWorkflowRun(id);
      if (!existing) throw new InputError("Workflow run not found.");
      const p = runDagTasks(existing);
      void p.catch(() => {});
      return { run: existing };
    }
    throw new InputError(`Unsupported action "${action}".`);
  });
}

import { connection } from "next/server";
import { body, handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";
import { getRoom, listRooms, listWorkflowRuns } from "@/lib/server/db";
import { orchestrateRoomGoal } from "@/lib/server/orchestrator";

export async function GET() {
  await connection();
  return handle(async () => ({ runs: await listWorkflowRuns(60) }));
}

export async function POST(request: Request) {
  return handle(async () => {
    const { roomId, goal } = await body<{ roomId?: string; goal: string }>(request);
    if (!goal?.trim()) throw new InputError("Provide a goal for the Chief of Staff.");
    const room = roomId ? await getRoom(roomId) : (await listRooms())[0];
    if (!room) throw new InputError("No room available to run orchestration.");
    const runPromise = orchestrateRoomGoal(room, goal.trim());
    // Wait briefly so initial run & tasks are persisted before returning
    await new Promise((r) => setTimeout(r, 150));
    void runPromise.catch(() => {});
    const latest = (await listWorkflowRuns(1))[0];
    return { run: latest };
  });
}

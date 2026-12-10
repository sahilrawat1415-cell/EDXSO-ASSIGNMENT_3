import { connection } from "next/server";
import { getAppStatus, getRoutingConfig, listModels } from "@/lib/server/models";
import { listBots, listRooms, listWorkflowRuns } from "@/lib/server/db";
import { handle } from "@/lib/server/http";
import { summaries } from "@/lib/server/service";
import { liveViews } from "@/lib/server/browserbase";
import { listSkills } from "@/lib/server/skills";
import { getApprovalCentreData } from "@/lib/server/security";
import { listSchedulesAndRuns } from "@/lib/server/scheduler";

export async function GET() {
  await connection();
  return handle(async () => {
    const [status, bots, rooms, conversations, models, skills, runs, approvalData, scheduleData, routing] = await Promise.all([
      getAppStatus(),
      listBots(),
      listRooms(),
      summaries(),
      listModels(),
      listSkills(),
      listWorkflowRuns(40),
      getApprovalCentreData(),
      listSchedulesAndRuns(),
      getRoutingConfig(),
    ]);
    return {
      status,
      bots,
      rooms,
      conversations,
      models,
      liveViews: liveViews(),
      skills,
      runs,
      approvals: approvalData.requests,
      auditLogs: approvalData.auditLogs,
      schedules: scheduleData.schedules,
      scheduleRuns: scheduleData.runs,
      routing,
    };
  });
}

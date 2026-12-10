import { connection } from "next/server";
import { body, handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";
import { getApprovalCentreData, resolveApprovalRequest } from "@/lib/server/security";

export async function GET() {
  await connection();
  return handle(async () => getApprovalCentreData());
}

export async function POST(request: Request) {
  return handle(async () => {
    const { approvalId, decision, note } = await body<{
      approvalId: string;
      decision: "approve" | "reject" | "cancel";
      note?: string;
    }>(request);
    if (!approvalId) throw new InputError("approvalId is required.");
    const approval = await resolveApprovalRequest(
      approvalId,
      decision === "approve",
      note,
      decision === "cancel",
    );
    return { approval };
  });
}

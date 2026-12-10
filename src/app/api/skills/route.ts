import { connection } from "next/server";
import type { SkillDefinition } from "@/lib/shared/types";
import { body, handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";
import { listSkills, removeSkill, upsertSkill } from "@/lib/server/skills";

export async function GET() {
  await connection();
  return handle(async () => ({ skills: await listSkills() }));
}

export async function POST(request: Request) {
  return handle(async () => {
    const input = await body<Omit<SkillDefinition, "updatedAt">>(request);
    if (!input.name?.trim()) throw new InputError("Skill name is required.");
    const skill = await upsertSkill(input);
    return { skill };
  });
}

export async function DELETE(request: Request) {
  return handle(async () => {
    const id = new URL(request.url).searchParams.get("id");
    if (!id) throw new InputError("Skill id is required.");
    await removeSkill(id);
  });
}

import { connection } from "next/server";
import type { MemoryScope } from "@/lib/shared/types";
import { body, handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";
import { listBots, listRooms } from "@/lib/server/db";
import {
  MEMORY_PROMPT_LIMIT,
  getProvenance,
  readScopedMemory,
  scopeMemoryPath,
  writeScopedMemory,
} from "@/lib/server/memory-files";

function isValidScope(s: string): s is MemoryScope {
  return /^(agent|room|project):[a-zA-Z0-9_-]+$/.test(s);
}

export async function GET(request: Request) {
  await connection();
  return handle(async () => {
    const url = new URL(request.url);
    const scopeParam = url.searchParams.get("scope");

    if (scopeParam) {
      if (!isValidScope(scopeParam)) throw new InputError("Invalid memory scope.");
      const [content, provenance] = await Promise.all([
        Promise.resolve(readScopedMemory(scopeParam)),
        getProvenance(scopeParam, 60),
      ]);
      return {
        scope: scopeParam,
        content,
        path: scopeMemoryPath(scopeParam),
        limit: MEMORY_PROMPT_LIMIT,
        provenance,
      };
    }

    const [bots, rooms, provenance] = await Promise.all([listBots(), listRooms(), getProvenance(undefined, 80)]);
    const projectIds = [...new Set(rooms.map((r) => r.projectId || r.id))];
    const scopes = [
      ...bots.map((b) => ({ scope: `agent:${b.id}` as MemoryScope, label: `${b.name} (${b.title})`, kind: "agent" as const })),
      ...rooms.map((r) => ({ scope: `room:${r.id}` as MemoryScope, label: `Room: ${r.name}`, kind: "room" as const })),
      ...projectIds.map((pid) => ({ scope: `project:${pid}` as MemoryScope, label: `Project: ${pid}`, kind: "project" as const })),
    ];
    return { scopes, provenance };
  });
}

export async function PUT(request: Request) {
  return handle(async () => {
    const { scope, content, why } = await body<{ scope: string; content: string; why?: string }>(request);
    if (!scope || !isValidScope(scope)) throw new InputError("Invalid memory scope.");
    if (typeof content !== "string") throw new InputError("Expected { content }.");
    const saved = writeScopedMemory(scope, content, {
      by: "Human Editor",
      why: why?.trim() || "Manual memory edit via Memory Manager",
      action: "manual_edit",
    });
    const provenance = await getProvenance(scope, 60);
    return { scope, content: saved, provenance };
  });
}

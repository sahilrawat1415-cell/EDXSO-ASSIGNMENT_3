import { existsSync, readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { ARTIFACTS_DIR } from "@/lib/server/config";

export async function GET(_req: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const safe = decodeURIComponent(name).replace(/[^a-zA-Z0-9._-]/g, "");
  const full = resolve(ARTIFACTS_DIR, safe);
  if (!safe || !full.startsWith(ARTIFACTS_DIR) || !existsSync(full)) {
    return Response.json({ error: "Artifact not found." }, { status: 404 });
  }
  const ext = extname(safe).toLowerCase();
  const type =
    ext === ".svg"
      ? "image/svg+xml"
      : ext === ".csv"
        ? "text/csv; charset=utf-8"
        : ext === ".md" || ext === ".txt"
          ? "text/plain; charset=utf-8"
          : "application/octet-stream";

  return new Response(readFileSync(full), {
    headers: { "Content-Type": type, "Cache-Control": "no-store" },
  });
}

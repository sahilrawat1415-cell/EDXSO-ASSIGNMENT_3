import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { connection } from "next/server";
import { ARTIFACTS_DIR } from "@/lib/server/config";
import { handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";
import { analyzeSalesSpreadsheet, listArtifactFiles } from "@/lib/server/spreadsheet";

export async function GET(request: Request) {
  await connection();
  return handle(async () => {
    const analyze = new URL(request.url).searchParams.get("analyze");
    if (analyze) {
      const analysis = await analyzeSalesSpreadsheet(analyze);
      return { analysis, files: listArtifactFiles() };
    }
    return { files: listArtifactFiles() };
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new InputError("Attach a CSV, XLSX, or Markdown file under field 'file'.");
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "");
    if (!safeName) throw new InputError("Invalid filename.");
    const buf = Buffer.from(await file.arrayBuffer());
    writeFileSync(join(ARTIFACTS_DIR, safeName), buf);
    return { uploaded: safeName, bytes: buf.byteLength, files: listArtifactFiles() };
  });
}

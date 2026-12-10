// Layered Persistent Markdown Memory (Module E):
// - Individual agent memory: data/workspaces/<botId>/MEMORY.md
// - Shared room memory:      data/rooms/<roomId>/MEMORY.md
// - Shared project memory:   data/projects/<projectId>/MEMORY.md
// Plus full provenance tracking (what, when, who, why) in SQLite.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { MemoryProvenanceEntry, MemoryScope } from "@/lib/shared/types";
import { PROJECTS_MEMORY_DIR, ROOMS_MEMORY_DIR, WORKSPACES_DIR } from "./config";
import { listMemoryProvenance, saveMemoryProvenance } from "./db";
import { publish } from "./bus";

export const MEMORY_PROMPT_LIMIT = { lines: 200, bytes: 16 * 1024 };

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "") || "default";
}

export function workspaceDir(botId: string): string {
  const dir = join(/*turbopackIgnore: true*/ WORKSPACES_DIR, safeId(botId));
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function scopeMemoryPath(scope: MemoryScope): string {
  const [kind, rawId] = scope.split(":");
  const id = safeId(rawId ?? "default");
  if (kind === "room") {
    const dir = join(/*turbopackIgnore: true*/ ROOMS_MEMORY_DIR, id);
    mkdirSync(dir, { recursive: true });
    return join(dir, "MEMORY.md");
  }
  if (kind === "project") {
    const dir = join(/*turbopackIgnore: true*/ PROJECTS_MEMORY_DIR, id);
    mkdirSync(dir, { recursive: true });
    return join(dir, "MEMORY.md");
  }
  return join(workspaceDir(id), "MEMORY.md");
}

export function memoryPath(botId: string): string {
  return scopeMemoryPath(`agent:${botId}`);
}

const SECRET_PATTERNS: RegExp[] = [
  /\b(sk|pk|rk|tvly|ak|ghp|gho|xox[abp]|ntn_|AIza)[-_A-Za-z0-9]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S+/gi,
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (m) => `«redacted ${m.length} chars»`);
  }
  return out;
}

export function readScopedMemory(scope: MemoryScope): string {
  const path = scopeMemoryPath(scope);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

export function readMemory(botId: string): string {
  return readScopedMemory(`agent:${botId}`);
}

export function writeScopedMemory(
  scope: MemoryScope,
  content: string,
  provenance?: { by: string; why: string; action?: MemoryProvenanceEntry["action"]; section?: string },
): string {
  const path = scopeMemoryPath(scope);
  const clean = redactSecrets(content);
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, clean, { mode: 0o600 });
  renameSync(tmp, path);

  if (provenance) {
    void recordProvenance({
      scope,
      section: provenance.section ?? "Document",
      what: `Updated ${scope} MEMORY.md (${clean.split("\n").length} lines)`,
      by: provenance.by,
      why: provenance.why,
      action: provenance.action ?? "manual_edit",
    });
  }
  const [kind, id] = scope.split(":");
  publish({ type: "memory-changed", botId: kind === "agent" ? id : scope, scope });
  return clean;
}

export function writeMemory(botId: string, content: string): string {
  return writeScopedMemory(`agent:${botId}`, content);
}

export function deleteWorkspace(botId: string): void {
  rmSync(workspaceDir(botId), { recursive: true, force: true });
}

function sliceForPrompt(full: string): { text: string; truncated: boolean } {
  let text = full.split("\n").slice(0, MEMORY_PROMPT_LIMIT.lines).join("\n");
  if (Buffer.byteLength(text) > MEMORY_PROMPT_LIMIT.bytes) {
    text = Buffer.from(text).subarray(0, MEMORY_PROMPT_LIMIT.bytes).toString("utf8");
  }
  return { text: text.trim(), truncated: text.length < full.trimEnd().length };
}

export function memoryForPrompt(botId: string): { text: string; truncated: boolean } {
  return sliceForPrompt(readScopedMemory(`agent:${botId}`));
}

export function sharedMemoryForPrompt(roomId?: string, projectId?: string): { roomText: string; projectText: string } {
  const roomText = roomId ? sliceForPrompt(readScopedMemory(`room:${roomId}`)).text : "";
  const projectText = projectId ? sliceForPrompt(readScopedMemory(`project:${projectId}`)).text : "";
  return { roomText, projectText };
}

export async function recordProvenance(input: Omit<MemoryProvenanceEntry, "id" | "when">): Promise<MemoryProvenanceEntry> {
  const entry: MemoryProvenanceEntry = {
    id: randomUUID().slice(0, 12),
    when: new Date().toISOString(),
    ...input,
    what: redactSecrets(input.what),
    why: redactSecrets(input.why),
  };
  await saveMemoryProvenance(entry).catch(() => {});
  return entry;
}

export async function getProvenance(scope?: MemoryScope, limit = 80): Promise<MemoryProvenanceEntry[]> {
  return listMemoryProvenance(scope, limit);
}

export function appendScopedMemory(
  scope: MemoryScope,
  note: string,
  section = "General",
  meta: { by: string; why: string } = { by: "agent", why: "Conversation insight" },
): string {
  const cleanNote = redactSecrets(note.trim().replace(/\n+/g, " "));
  const today = new Date().toISOString().slice(0, 10);
  const line = `- ${cleanNote} _(${today} · ${meta.by} — ${meta.why.slice(0, 80)})_`;
  let content = readScopedMemory(scope).trimEnd();
  if (!content) {
    const label = scope.startsWith("project:")
      ? "Project Shared Memory"
      : scope.startsWith("room:")
        ? "Room Shared Memory"
        : "Agent Memory";
    content = `# ${label} (${scope})\n`;
  }

  const heading = `## ${section.trim()}`;
  const lines = content.split("\n");
  const idx = lines.findIndex((l) => l.trim().toLowerCase() === heading.toLowerCase());
  if (idx >= 0) {
    let end = idx + 1;
    while (end < lines.length && !lines[end].startsWith("## ")) end++;
    while (end > idx + 1 && lines[end - 1].trim() === "") end--;
    lines.splice(end, 0, line);
    content = lines.join("\n");
  } else {
    content = `${content}${content ? "\n\n" : ""}${heading}\n${line}`;
  }

  const saved = writeScopedMemory(scope, `${content}\n`);
  void recordProvenance({
    scope,
    section,
    what: cleanNote,
    by: meta.by,
    why: meta.why,
    action: "add",
  });
  return saved;
}

export function appendMemory(botId: string, note: string, section?: string, meta?: { by: string; why: string }): string {
  return appendScopedMemory(`agent:${botId}`, note, section || "Notes", meta);
}

export function editScopedMemory(
  scope: MemoryScope,
  find: string,
  replace: string,
  meta: { by: string; why: string } = { by: "agent", why: "Memory correction" },
): { ok: boolean; reason?: string } {
  const content = readScopedMemory(scope);
  const count = content.split(find).length - 1;
  if (!find || count === 0) return { ok: false, reason: "That exact text isn't in MEMORY.md. Read it again and copy the text exactly." };
  if (count > 1) return { ok: false, reason: `That text appears ${count} times. Include more surrounding words so it matches once.` };
  writeScopedMemory(scope, content.replace(find, redactSecrets(replace)));
  void recordProvenance({
    scope,
    section: "Edit",
    what: replace ? `Replaced "${find.slice(0, 60)}" → "${replace.slice(0, 60)}"` : `Removed "${find.slice(0, 80)}"`,
    by: meta.by,
    why: meta.why,
    action: "edit",
  });
  return { ok: true };
}

export function editMemory(botId: string, find: string, replace: string, meta?: { by: string; why: string }): { ok: boolean; reason?: string } {
  return editScopedMemory(`agent:${botId}`, find, replace, meta);
}

export function ensureInitialSharedMemory(roomId: string, roomName: string, projectId?: string) {
  const roomScope: MemoryScope = `room:${roomId}`;
  if (!readScopedMemory(roomScope).trim()) {
    writeScopedMemory(
      roomScope,
      `# ${roomName} — Shared Room Memory\n\n## Decisions\n\n## Shared Findings\n\n## Open Questions\n`,
    );
  }
  if (projectId) {
    const projectScope: MemoryScope = `project:${projectId}`;
    if (!readScopedMemory(projectScope).trim()) {
      writeScopedMemory(
        projectScope,
        `# Project Memory (${projectId})\n\n## User Preferences\n\n## Key Decisions\n\n## Historical Task Context\n`,
      );
    }
  }
}

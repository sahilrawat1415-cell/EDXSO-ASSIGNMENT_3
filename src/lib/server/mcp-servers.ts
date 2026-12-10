// MCP servers: remote HTTP/SSE or local stdio servers.
// SECURITY: Stdio MCP servers execute local OS commands and are strictly blocked until
// explicitly approved in the Approval Centre (or OPENCREWBOT_ALLOW_STDIO_MCP=true).
import { randomUUID } from "node:crypto";
import { MCPClient } from "@mastra/mcp";
import type { ToolsInput } from "@mastra/core/agent";
import type { McpServer } from "@/lib/shared/types";
import { getSetting, setSetting } from "./db";
import { InputError } from "./errors";
import { queueApprovalRequest } from "./security";

interface StoredServer {
  id: string;
  name: string;
  transport?: "http" | "stdio";
  url: string;
  command?: string;
  args?: string[];
  approved?: boolean;
  token?: string;
  headers?: Record<string, string>;
}

const KEY = "mcp.servers";

async function stored(): Promise<StoredServer[]> {
  return (await getSetting<StoredServer[]>(KEY)) ?? [];
}

function toPublic(s: StoredServer): McpServer {
  const transport = s.transport ?? "http";
  return {
    id: s.id,
    name: s.name,
    transport,
    url: s.url,
    command: s.command,
    args: s.args,
    approved: transport === "http" ? true : Boolean(s.approved || process.env.OPENCREWBOT_ALLOW_STDIO_MCP === "true"),
    hasToken: Boolean(s.token),
    headerNames: Object.keys(s.headers ?? {}),
  };
}

export async function listServers(): Promise<McpServer[]> {
  return (await stored()).map(toPublic);
}

export function serverKey(id: string): string {
  return `mcp_${id}`;
}

function validate(input: { name?: string; transport?: "http" | "stdio"; url?: string; command?: string }) {
  if (!input.name?.trim()) throw new InputError("Give the server a name.");
  if (input.transport === "stdio") {
    if (!input.command?.trim()) throw new InputError("Provide a command for a local stdio MCP server.");
    return;
  }
  try {
    const url = new URL(input.url ?? "");
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
      throw new InputError("Use an https:// URL (http is only allowed for localhost).");
    }
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError("That doesn't look like a URL.");
  }
}

export async function setServerApproved(id: string, approved: boolean): Promise<void> {
  const current = await stored();
  await setSetting(
    KEY,
    current.map((s) => (s.id === id ? { ...s, approved } : s)),
  );
}

export async function addServer(input: {
  name: string;
  transport?: "http" | "stdio";
  url?: string;
  command?: string;
  args?: string[];
  token?: string;
  headers?: Record<string, string>;
}): Promise<{ server: McpServer; approvalId?: string }> {
  validate(input);
  const transport = input.transport ?? "http";
  const isStdio = transport === "stdio";
  const autoAllowStdio = process.env.OPENCREWBOT_ALLOW_STDIO_MCP === "true";

  const server: StoredServer = {
    id: randomUUID().slice(0, 6),
    name: input.name.trim().slice(0, 40),
    transport,
    url: (input.url ?? "").trim(),
    command: input.command?.trim() || undefined,
    args: input.args?.filter(Boolean),
    approved: isStdio ? autoAllowStdio : true,
    token: input.token?.trim() || undefined,
    headers: Object.fromEntries(Object.entries(input.headers ?? {}).filter(([k, v]) => k.trim() && v.trim())),
  };
  await setSetting(KEY, [...(await stored()), server]);

  if (isStdio && !autoAllowStdio) {
    const req = await queueApprovalRequest({
      botId: "system",
      toolName: "mcp_stdio_register",
      actionTitle: `Approve local stdio MCP command: ${server.name}`,
      preview: `Command: ${server.command} ${(server.args ?? []).join(" ")}`,
      target: server.command,
      args: { serverId: server.id, command: server.command, args: server.args ?? [] },
      risk: "high",
      policyReason: "Stdio MCP servers spawn local OS processes and require explicit human approval before execution.",
      onResolved: async (approved) => {
        await setServerApproved(server.id, approved);
      },
    });
    return { server: toPublic(server), approvalId: req.id };
  }

  return { server: toPublic(server) };
}

export async function removeServer(id: string): Promise<void> {
  await setSetting(
    KEY,
    (await stored()).filter((s) => s.id !== id),
  );
}

function assertExecutable(server: StoredServer) {
  if ((server.transport ?? "http") === "stdio" && !server.approved && process.env.OPENCREWBOT_ALLOW_STDIO_MCP !== "true") {
    throw new InputError(`Stdio MCP server "${server.name}" is awaiting approval in the Approval Centre and cannot spawn yet.`);
  }
}

function clientFor(servers: StoredServer[], id: string): MCPClient {
  return new MCPClient({
    id,
    timeout: 30_000,
    servers: Object.fromEntries(
      servers.map((s) => [
        serverKey(s.id),
        s.transport === "stdio" && s.command
          ? { command: s.command, args: s.args ?? [] }
          : {
              url: new URL(s.url),
              requestInit: {
                headers: { ...(s.headers ?? {}), ...(s.token ? { Authorization: `Bearer ${s.token}` } : {}) },
              },
            },
      ]),
    ),
  });
}

export async function testServer(id: string): Promise<{ tools: number }> {
  const server = (await stored()).find((s) => s.id === id);
  if (!server) throw new InputError("That server doesn't exist.");
  assertExecutable(server);
  const client = clientFor([server], `test-${id}-${Date.now()}`);
  try {
    return { tools: Object.keys(await client.listTools()).length };
  } finally {
    await client.disconnect().catch(() => {});
  }
}

export async function mcpTools(ids: string[], clientId: string): Promise<{ tools: ToolsInput; close: () => Promise<void>; errors: string[] }> {
  const servers = (await stored()).filter((s) => ids.includes(s.id));
  if (servers.length === 0) return { tools: {}, close: async () => {}, errors: [] };
  const tools: ToolsInput = {};
  const errors: string[] = [];
  const clients: MCPClient[] = [];
  for (const server of servers) {
    try {
      assertExecutable(server);
      const client = clientFor([server], `${clientId}-${server.id}`);
      clients.push(client);
      Object.assign(tools, await client.listTools());
    } catch (error) {
      errors.push(`${server.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { tools, errors, close: async () => void (await Promise.all(clients.map((c) => c.disconnect().catch(() => {})))) };
}

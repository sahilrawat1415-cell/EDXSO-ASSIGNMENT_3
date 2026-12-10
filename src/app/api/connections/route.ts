import { connection } from "next/server";
import type { ConnectionsState } from "@/lib/shared/types";
import { handle } from "@/lib/server/http";
import { keys } from "@/lib/server/config";
import { listApps } from "@/lib/server/composio";
import { listServers } from "@/lib/server/mcp-servers";
import { mcpServerNames } from "@/lib/server/connectors";
import { listNativeIntegrations } from "@/lib/server/integrations";

export async function GET() {
  await connection();
  return handle(async (): Promise<ConnectionsState> => {
    const [mcpServers, nativeIntegrations] = await Promise.all([listServers(), listNativeIntegrations()]);
    for (const s of mcpServers) mcpServerNames.set(s.id, s.name);
    if (!keys.composio()) return { composio: { enabled: false, apps: [] }, mcpServers, nativeIntegrations };
    try {
      return { composio: { enabled: true, apps: await listApps() }, mcpServers, nativeIntegrations };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't reach Composio.";
      return { composio: { enabled: true, apps: [], error: message }, mcpServers, nativeIntegrations };
    }
  });
}

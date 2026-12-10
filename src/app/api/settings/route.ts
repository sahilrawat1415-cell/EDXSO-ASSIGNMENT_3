import { connection } from "next/server";
import type { TaskRoutingConfig } from "@/lib/shared/types";
import { body, handle } from "@/lib/server/http";
import {
  getAppStatus,
  getRoutingConfig,
  listModels,
  saveRoutingConfig,
  updateVaultSecrets,
  type StoredProviderSecrets,
} from "@/lib/server/models";
import { connectionsChanged } from "@/lib/server/connectors";

import { listBots } from "@/lib/server/db";
import { applyBestLiveModelToAllBots, boot } from "@/lib/server/service";

export async function GET() {
  await connection();
  return handle(async () => {
    await boot();
    const [status, routing, models, bots] = await Promise.all([getAppStatus(), getRoutingConfig(), listModels(true), listBots()]);
    return { status, routing, models, bots };
  });
}

export async function PUT(request: Request) {
  return handle(async () => {
    await boot();
    const payload = await body<{
      secrets?: Partial<StoredProviderSecrets>;
      routing?: TaskRoutingConfig;
      applyBestModelToAll?: boolean;
    }>(request);

    if (payload.secrets) {
      await updateVaultSecrets(payload.secrets);
      await connectionsChanged();
    }
    if (payload.routing) {
      await saveRoutingConfig(payload.routing);
    }
    if (payload.applyBestModelToAll) {
      await applyBestLiveModelToAllBots();
    }

    const [status, routing, models, bots] = await Promise.all([getAppStatus(), getRoutingConfig(), listModels(true), listBots()]);
    return { status, routing, models, bots };
  });
}

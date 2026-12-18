import { forTenant, type AssetRow, type TenantDb } from "../db/index.ts";
import type { IngestMessage } from "../import/messages.ts";
import { deleteMemberVector, processAudience } from "./audience.ts";
import { resolveAssetMentions } from "./mentions.ts";
import { isTransient, type PipelineServices } from "./services.ts";
import { staleWorks, syncWork } from "./sync.ts";
import { groupAsset } from "./works.ts";

/**
 * One queue message, start to finish. Every step reads what's in D1 now and writes the same result
 * for the same input, so a retried or repeated message is safe.
 */
export async function handleMessage(d1: D1Database, services: PipelineServices, message: IngestMessage): Promise<void> {
  const db = forTenant(d1, message.tenantId);
  if (message.type === "asset") return processAsset(db, services, message.assetId);
  if (message.type === "audience") return processAudience(db, services, message.audienceMemberId);
  if (message.type === "delete" && "assetId" in message) return processAssetDelete(db, services);
  if (message.type === "delete" && "audienceMemberId" in message) return deleteMemberVector(services, message.tenantId, message.audienceMemberId);
  throw new UnknownMessage(message);
}

export async function processAsset(db: TenantDb, services: PipelineServices, assetId: string): Promise<void> {
  const asset = await db.first<AssetRow>("SELECT * FROM assets WHERE tenant_id = ?1 AND id = ?2", assetId);
  if (!asset) return services.log("asset_gone", { assetId });

  const { workId, leftWorkId } = await groupAsset(db, services, asset);
  await resolveAssetMentions(db, assetId);
  await syncWork(db, services, workId);
  if (leftWorkId) await syncWork(db, services, leftWorkId);
}

/** The asset row is already gone, so every work that lost its source asset is rebuilt or dropped. */
async function processAssetDelete(db: TenantDb, services: PipelineServices): Promise<void> {
  for (const workId of await staleWorks(db)) await syncWork(db, services, workId);
}

class UnknownMessage extends Error {
  readonly status = 400;
  constructor(message: unknown) {
    super(`Unknown ingest message: ${JSON.stringify(message)}`);
  }
}

const retryDelay = (attempts: number) => Math.min(60 * 2 ** (attempts - 1), 900);

/** Acks what's done or can't be helped by a retry, and retries transient failures with a growing delay. */
export async function consumeBatch(batch: MessageBatch<IngestMessage>, d1: D1Database, services: PipelineServices): Promise<void> {
  for (const message of batch.messages) {
    try {
      await handleMessage(d1, services, message.body);
      message.ack();
    } catch (error) {
      const transient = isTransient(error);
      services.log(transient ? "message_retry" : "message_failed", {
        id: message.id,
        attempts: message.attempts,
        body: message.body,
        error: String(error),
      });
      if (transient) message.retry({ delaySeconds: retryDelay(message.attempts) });
      else message.ack();
    }
  }
}

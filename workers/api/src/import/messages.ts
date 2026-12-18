/** What `POST /import` and the delete routes send to the `INGEST` queue, for the pipeline to consume. */
export type IngestMessage =
  | { type: "asset"; tenantId: string; assetId: string }
  | { type: "audience"; tenantId: string; audienceMemberId: string }
  | { type: "delete"; tenantId: string; assetId: string }
  | { type: "delete"; tenantId: string; audienceMemberId: string };

const SEND_BATCH_LIMIT = 100;

export async function enqueue(queue: Queue, messages: IngestMessage[]): Promise<void> {
  for (let start = 0; start < messages.length; start += SEND_BATCH_LIMIT) {
    await queue.sendBatch(messages.slice(start, start + SEND_BATCH_LIMIT).map((body) => ({ body })));
  }
}

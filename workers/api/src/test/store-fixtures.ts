import { exports } from "cloudflare:workers";
import { createKey } from "../keys/keys.ts";
import { MemoryVectorIndex } from "../search/memory-vectors.ts";
import { mention, seedMember, seedWork } from "../search/test-fixtures.ts";
import { seedTenant, type SeededTenant } from "./seed.ts";

export const BASE = "https://build40for40.com/day35/api";

export const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

export interface StoreTenant extends SeededTenant {
  key: string;
  vectors: MemoryVectorIndex;
}

/** A tenant and an API key for it, with no content. */
export async function keyedTenant(name?: string): Promise<StoreTenant> {
  const tenant = await seedTenant(name);
  const { key } = await createKey(tenant.db, "test");
  return { ...tenant, key, vectors: new MemoryVectorIndex() };
}

/**
 * A small fake brain. Four works of The Test Show: w1 to w3 on YouTube, w1, w2 and w4 on Spotify, so w3 is
 * missing from Spotify and w4 from YouTube. w1 is top decile and old, w2's YouTube copy wants a short and has
 * one derivative, and w4's Spotify copy might be w3 (a match in review). Sophie is an LP mentioned in w3,
 * Olive opted out, and Nina has never been contacted.
 */
export async function seedStore(name?: string): Promise<StoreTenant> {
  const tenant = await keyedTenant(name);
  const { db, vectors } = tenant;
  const header = (id: string, text: string) => [{ id, text, kind: "header" as const }];

  await seedWork(db, vectors, {
    id: "w1",
    title: "Raising a seed round",
    platforms: ["youtube", "spotify"],
    topics: ["fundraising"],
    guest: "Pat Example",
    published_at: "2026-03-01T09:00:00Z",
    chunks: header("w1-h", "Raising a seed round with Pat Example"),
  });
  await seedWork(db, vectors, {
    id: "w2",
    title: "Quantum labs",
    platforms: ["youtube", "spotify"],
    topics: ["deeptech"],
    published_at: "2026-04-01T09:00:00Z",
    chunks: header("w2-h", "Quantum labs and the research behind them"),
  });
  await seedWork(db, vectors, {
    id: "w3",
    title: "Lab money",
    platforms: ["youtube"],
    topics: ["fundraising", "deeptech"],
    published_at: "2026-05-01T09:00:00Z",
    chunks: header("w3-h", "Lab money: funding deep tech research"),
  });
  await seedWork(db, vectors, {
    id: "w4",
    title: "Lab money (audio)",
    platforms: ["spotify"],
    topics: ["deeptech"],
    published_at: "2026-05-02T09:00:00Z",
    chunks: header("w4-h", "Lab money audio"),
  });

  await db.batch([
    db.prepare("UPDATE assets SET top_decile = 1, rank_percentile = 0.95, views = 120000 WHERE tenant_id = ?1 AND id = 'w1-youtube'"),
    db.prepare("UPDATE assets SET top_decile = 0, rank_percentile = 0.4 WHERE tenant_id = ?1 AND id <> 'w1-youtube'"),
    db.prepare(`UPDATE assets SET missing_derivatives = '["short"]' WHERE tenant_id = ?1 AND id = 'w2-youtube'`),
    db.prepare(
      `INSERT INTO assets (tenant_id, id, title, kind, show, language, platform, url, published_at, parent_id, timeliness, tagged_by,
         tag_confidence, contract_version)
       VALUES (?1, 'w2-short', 'Quantum labs in 60 seconds', 'short', 'test_show', 'en', 'tiktok', 'https://example.com/tiktok/w2-short',
         '2026-04-10T09:00:00Z', 'w2-youtube', 'evergreen', 'agent', 0.5, '0.4')`,
    ),
    db.prepare(
      `INSERT INTO asset_moments (tenant_id, id, asset_id, ordinal, start_ms, end_ms, summary, clip_worthy)
       VALUES (?1, 'w2-youtube#0', 'w2-youtube', 0, 60000, 120000, 'Why quantum labs need patient money', 1)`,
    ),
    db.prepare("INSERT INTO moment_topics (tenant_id, moment_id, topic_id, confidence) VALUES (?1, 'w2-youtube#0', 'deeptech', 0.9)"),
    db.prepare(
      `INSERT INTO metric_snapshots (tenant_id, asset_id, captured_at, views) VALUES
         (?1, 'w2-youtube', '2026-04-08T00:00:00Z', 900), (?1, 'w2-youtube', '2026-05-01T00:00:00Z', 2400)`,
    ),
    db.prepare(
      `INSERT INTO work_matches (tenant_id, asset_id, candidate_asset_id, same_content, same_guest, clip_of, decision, decided_by)
       VALUES (?1, 'w4-spotify', 'w3-youtube', 0.55, 0.8, 0.1, 'review', 'code'),
              (?1, 'w1-spotify', 'w1-youtube', 0.95, 0.9, 0.05, 'linked', 'code')`,
    ),
  ]);

  const channels = [{ type: "newsletter", name: "Sample Notes", audience_size: 4000 }];
  await seedMember(db, vectors, {
    id: "m-sophie",
    name: "Sophie Sample",
    segment: "lp",
    organisation: "Sample Capital",
    languages: ["en", "fr"],
    relationships: ["lp"],
    owned_channels: channels,
    last_contacted_at: daysAgo(10),
    topics: [["fundraising", 1]],
  });
  await seedMember(db, vectors, {
    id: "m-olive",
    name: "Olive Optout",
    segment: "founder",
    languages: ["en"],
    owned_channels: channels,
    consent: "opted_out",
    topics: [["fundraising", 1]],
  });
  await seedMember(db, vectors, {
    id: "m-nina",
    name: "Nina Never",
    segment: "journalist_pr",
    languages: ["en"],
    owned_channels: channels,
    topics: [["deeptech", 1]],
  });
  await mention(db, "w1-youtube", "Pat Example", "guest", null);
  await mention(db, "w3-youtube", "Sophie Sample", "mentioned", "m-sophie");
  await mention(db, "w2-youtube", "Sophie Sample", "mentioned", "m-sophie");
  return tenant;
}

/** Calls the API Worker with the tenant's key as a bearer. */
export function call(key: string | null, method: string, path: string, body?: unknown): Promise<Response> {
  const headers = new Headers();
  if (key) headers.set("Authorization", `Bearer ${key}`);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  return exports.default.fetch(
    new Request(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }),
  );
}

let rpcId = 0;

/** One JSON-RPC message to the MCP endpoint, the 2025-06-18 way most clients still speak. Answers are SSE or JSON. */
export function mcpRequest(key: string | null, method: string, params?: unknown, url = `${BASE}/mcp`): Request {
  const headers = new Headers({
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-06-18",
  });
  if (key) headers.set("Authorization", `Bearer ${key}`);
  return new Request(url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
}

export async function rpcResult<T>(response: Response): Promise<T> {
  const raw = await response.text();
  const data = response.headers.get("Content-Type")?.includes("text/event-stream")
    ? raw
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => line.slice("data: ".length))
        .join("")
    : raw;
  const message = JSON.parse(data) as { result?: T; error?: { message: string } };
  if (message.error) throw new Error(`MCP error: ${message.error.message}`);
  return message.result!;
}

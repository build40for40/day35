import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { revokeKey } from "./keys/keys.ts";
import { call, keyedTenant, mcpRequest, rpcResult, seedStore } from "./test/store-fixtures.ts";

const BASE = "https://build40for40.com/day35/api";

describe("api", () => {
  it("answers the health check", async () => {
    const response = await exports.default.fetch(`${BASE}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("answers 404 for an unknown route", async () => {
    const response = await exports.default.fetch(`${BASE}/nope`);
    expect(response.status).toBe(404);
  });
});

describe("tenant routes", () => {
  it("imports behind an API key", async () => {
    const { key } = await keyedTenant();
    const line = JSON.stringify({ record_type: "asset", id: "fake:1" });
    expect((await call(null, "POST", "/import", line)).status).toBe(401);
    const response = await call(key, "POST", "/import", line);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: false, rejected: 1 });
    expect((await call(key, "GET", "/vocabulary")).status).toBe(200);
  });

  it("searches behind an API key", async () => {
    const { key } = await seedStore();
    const body = { topic_ids: ["deeptech"] };
    expect((await call(null, "POST", "/search/audience", body)).status).toBe(401);
    const response = await call(key, "POST", "/search/audience", body);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { amplifiers: { id: string }[] }).amplifiers.map((a) => a.id)).toEqual(["m-nina"]);
  });

  it("keeps search to the key's tenant", async () => {
    await seedStore();
    const { key } = await keyedTenant();
    const response = await call(key, "POST", "/search/audience", { topic_ids: ["deeptech"] });
    expect(await response.json()).toEqual({ amplifiers: [] });
  });

  it("refuses an unknown or revoked key", async () => {
    const { key, db } = await keyedTenant();
    expect((await call("d35_not-a-real-key", "GET", "/assets")).status).toBe(401);
    const [{ id }] = await db.all<{ id: string }>("SELECT id FROM api_keys WHERE tenant_id = ?1");
    await revokeKey(db, id);
    expect((await call(key, "GET", "/assets")).status).toBe(401);
  });

  it("serves MCP behind an API key", async () => {
    const { key } = await seedStore();
    expect((await exports.default.fetch(mcpRequest(null, "tools/list"))).status).toBe(401);
    const response = await exports.default.fetch(mcpRequest(key, "tools/list"));
    expect(response.status).toBe(200);
    const { tools } = await rpcResult<{ tools: { name: string }[] }>(response);
    expect(tools.map((t) => t.name)).toContain("list_gaps");

    const call = await exports.default.fetch(mcpRequest(key, "tools/call", { name: "get_asset", arguments: { asset_id: "w1-youtube" } }));
    const result = await rpcResult<{ content: { text: string }[] }>(call);
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ id: "w1-youtube", top_decile: true });
  });
});

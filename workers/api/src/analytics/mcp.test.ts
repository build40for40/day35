import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { handleMcp } from "../mcp/server.ts";
import { keyedTenant, mcpRequest, rpcResult } from "../test/store-fixtures.ts";
import type { AnalyticsList, AssetAnalyticsDetail } from "./read.ts";
import { insertAsset } from "./test-helpers.ts";

interface ToolResult {
  isError?: boolean;
  content: { type: "text"; text: string }[];
}

async function tool(key: string, tenantId: string, args: Record<string, unknown>) {
  const request = mcpRequest(key, "tools/call", { name: "get_analytics", arguments: args });
  const result = await rpcResult<ToolResult>(await handleMcp({ env, tenantId, request, search: null }));
  return { error: result.isError === true, body: result.content[0]!.text };
}

describe("MCP get_analytics", () => {
  it("lists a tenant's assets with headline numbers, and one asset in full", async () => {
    const t = await keyedTenant();
    await insertAsset(t.db, { id: "ep1", metrics: { views: 10 } });
    await insertAsset(t.db, { id: "sp1", platform: "spotify" });
    const other = await keyedTenant();
    await insertAsset(other.db, { id: "theirs" });

    const list = await tool(t.key, t.tenantId, { sort: "views" });
    const parsed = JSON.parse(list.body) as AnalyticsList;
    expect(parsed.assets.map((a) => a.id)).toEqual(["ep1", "sp1"]);
    expect(parsed.assets[1]!.headline[0]!.value).toBeNull();

    const one = JSON.parse((await tool(t.key, t.tenantId, { asset_id: "ep1" })).body) as AssetAnalyticsDetail;
    expect(one.id).toBe("ep1");
    expect(await tool(t.key, t.tenantId, { asset_id: "theirs" })).toMatchObject({ error: true, body: "No asset theirs" });
    expect((await tool(t.key, t.tenantId, { platform: "myspace" })).error).toBe(true);
  });
});

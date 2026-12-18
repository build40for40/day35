import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { revokeKey } from "../keys/keys.ts";
import { connect, fakeHost, fakeSignIn, MCP_ORIGIN } from "../test/oauth-fixtures.ts";
import { keyedTenant, mcpRequest, rpcResult, seedStore } from "../test/store-fixtures.ts";

const MCP_URL: string = env.MCP_RESOURCE;
const OLD_MCP_URL = "https://build40for40.com/day35/api/mcp";
const METADATA_URL = `${MCP_ORIGIN}/.well-known/oauth-protected-resource/mcp`;

interface ToolResult {
  isError?: boolean;
  content: { type: "text"; text: string }[];
}

const send = (bearer: string | null, method: string, params?: unknown, url = MCP_URL) => exports.default.fetch(mcpRequest(bearer, method, params, url));

async function callTool(bearer: string, name: string, args: Record<string, unknown> = {}, url = MCP_URL): Promise<ToolResult> {
  return rpcResult<ToolResult>(await send(bearer, "tools/call", { name, arguments: args }, url));
}

describe("MCP discovery", () => {
  it("challenges a request with no token, pointing at the resource metadata", async () => {
    const response = await send(null, "tools/list");
    expect(response.status).toBe(401);
    const challenge = response.headers.get("WWW-Authenticate")!;
    expect(challenge).toMatch(/^Bearer /);
    expect(challenge).toContain(`resource_metadata="${METADATA_URL}"`);
  });

  it("serves the resource metadata under the resource's path and at the root", async () => {
    for (const url of [METADATA_URL, `${MCP_ORIGIN}/.well-known/oauth-protected-resource`]) {
      const response = await exports.default.fetch(url);
      expect(response.status, url).toBe(200);
      expect(await response.json()).toMatchObject({ resource: MCP_URL, authorization_servers: [MCP_ORIGIN] });
    }
  });

  it("serves the authorization server metadata with registration", async () => {
    const response = await exports.default.fetch(`${MCP_ORIGIN}/.well-known/oauth-authorization-server`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      issuer: MCP_ORIGIN,
      authorization_endpoint: `${MCP_ORIGIN}/authorize`,
      token_endpoint: `${MCP_ORIGIN}/token`,
      registration_endpoint: `${MCP_ORIGIN}/register`,
      code_challenge_methods_supported: expect.arrayContaining(["S256"]),
      client_id_metadata_document_supported: true,
    });
  });

  it("sends a browser at the bare host to the landing page, and treats anything else there as MCP", async () => {
    const page = await exports.default.fetch(`${MCP_ORIGIN}/`, { headers: { Accept: "text/html" }, redirect: "manual" });
    expect(page.status).toBe(302);
    expect(page.headers.get("Location")).toBe("https://build40for40.com/day35/");
    const { key } = await keyedTenant();
    const { tools } = await rpcResult<{ tools: unknown[] }>(await send(key, "tools/list", undefined, `${MCP_ORIGIN}/`));
    expect(tools.length).toBeGreaterThan(0);
  });

  it("answers 404 for anything else on the MCP host", async () => {
    expect((await exports.default.fetch(`${MCP_ORIGIN}/day35/api/health`)).status).toBe(404);
  });
});

describe("API keys on the MCP", () => {
  it("still opens the old path and the OAuth host, and stops when revoked", async () => {
    const tenant = await seedStore();
    for (const url of [OLD_MCP_URL, MCP_URL]) {
      const asset = await callTool(tenant.key, "get_asset", { asset_id: "w1-youtube" }, url);
      expect(asset.isError, url).toBeFalsy();
      expect(JSON.parse(asset.content[0]!.text)).toMatchObject({ id: "w1-youtube" });
    }
    const [{ id }] = await tenant.db.all<{ id: string }>("SELECT id FROM api_keys WHERE tenant_id = ?1");
    await revokeKey(tenant.db, id!);
    for (const url of [OLD_MCP_URL, MCP_URL]) expect((await send(tenant.key, "tools/list", undefined, url)).status, url).toBe(401);
  });

  it("refuses a bearer that is neither a key nor a token", async () => {
    expect((await send("d35_not-a-real-key", "tools/list")).status).toBe(401);
    expect((await send("made-up", "tools/list")).status).toBe(401);
  });
});

describe("OAuth tokens on the MCP", () => {
  it("open the tenant the person signed in to, and never another tenant's", async () => {
    const host = fakeHost();
    const mine = await seedStore();
    const theirs = await keyedTenant("Someone Else's Fund");
    const myToken = await connect(host, fakeSignIn(mine.tenantId));
    const theirToken = await connect(host, fakeSignIn(theirs.tenantId, "other@example.com"));

    const asset = await callTool(myToken, "get_asset", { asset_id: "w1-youtube" });
    expect(JSON.parse(asset.content[0]!.text)).toMatchObject({ id: "w1-youtube", title: "Raising a seed round" });

    const elsewhere = await callTool(theirToken, "get_asset", { asset_id: "w1-youtube" });
    expect(elsewhere).toMatchObject({ isError: true, content: [{ text: "No asset w1-youtube" }] });
  });

  it("reach the plays as the token's tenant", async () => {
    const host = fakeHost();
    const tenant = await keyedTenant();
    const token = await connect(host, fakeSignIn(tenant.tenantId));
    const plays = await callTool(token, "list_plays", { date: "2026-12-18" });
    expect(plays.isError).toBeFalsy();
    expect(JSON.parse(plays.content[0]!.text)).toMatchObject({ date: "2026-12-18", plays: [] });
  });

  it("carry the signed-in user to the member tools, which an API key can't use", async () => {
    const host = fakeHost();
    const tenant = await keyedTenant();
    const token = await connect(host, fakeSignIn(tenant.tenantId));
    expect((await callTool(token, "list_members")).content[0]!.text).toMatch(/Sign-in isn't switched on/);
    expect((await callTool(tenant.key, "list_members")).content[0]!.text).toMatch(/API key can't/);
  });

  it("don't work on the old path, which only takes keys and the session cookie", async () => {
    const host = fakeHost();
    const tenant = await keyedTenant();
    const token = await connect(host, fakeSignIn(tenant.tenantId));
    expect((await send(token, "tools/list", undefined, OLD_MCP_URL)).status).toBe(401);
  });
});

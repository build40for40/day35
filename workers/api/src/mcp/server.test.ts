import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { fakeServices } from "../search/test-fixtures.ts";
import { keyedTenant, mcpRequest, rpcResult, seedStore, type StoreTenant } from "../test/store-fixtures.ts";
import { addDays, londonDate } from "../plays/time.ts";
import { handleMcp } from "./server.ts";

interface Tool {
  name: string;
  description: string;
  inputSchema: { properties: Record<string, { properties?: Record<string, { enum?: string[] }> }> };
}

interface ToolResult {
  isError?: boolean;
  content: { type: "text"; text: string }[];
}

async function mcp<T>(tenant: StoreTenant, method: string, params?: unknown, search = true): Promise<T> {
  const request = mcpRequest(tenant.key, method, params);
  const services = search ? { ...fakeServices(), vectors: tenant.vectors } : null;
  return rpcResult<T>(await handleMcp({ env, tenantId: tenant.tenantId, request, search: services }));
}

async function tool<T = unknown>(tenant: StoreTenant, name: string, args: Record<string, unknown> = {}, search = true): Promise<T> {
  const result = await mcp<ToolResult>(tenant, "tools/call", { name, arguments: args }, search);
  if (result.isError) throw new Error(result.content[0]!.text);
  return JSON.parse(result.content[0]!.text) as T;
}

async function toolError(tenant: StoreTenant, name: string, args: Record<string, unknown> = {}, search = true): Promise<string> {
  const result = await mcp<ToolResult>(tenant, "tools/call", { name, arguments: args }, search);
  expect(result.isError).toBe(true);
  return result.content[0]!.text;
}

const STORE_TOOLS = ["search_content", "find_amplifiers", "get_asset", "get_analytics", "get_audience_member", "related", "list_gaps", "update_tags", "log_contact"];
const PLAYS_TOOLS = ["add_note", "forget_note", "list_notes", "list_occasions", "list_plays", "save_plays", "skip_play"];
const ONBOARDING_TOOLS = ["get_onboarding", "save_answer", "set_vocabulary", "add_content", "add_amplifiers"];
const MEMBER_TOOLS = ["list_members", "remove_member", "list_invites", "create_invite", "revoke_invite"];

describe("MCP server", () => {
  it("lists every store, plays, onboarding and member tool, with the tenant's topics in the search filter", async () => {
    const tenant = await seedStore();
    const { tools } = await mcp<{ tools: Tool[] }>(tenant, "tools/list");
    expect(tools.map((t) => t.name).sort()).toEqual([...STORE_TOOLS, ...PLAYS_TOOLS, ...ONBOARDING_TOOLS, ...MEMBER_TOOLS].sort());
    const search = tools.find((t) => t.name === "search_content")!;
    expect(search.inputSchema.properties.filters!.properties!.topic!.enum).toEqual(["deeptech", "fundraising"]);
    for (const t of tools) expect(t.description.length, t.name).toBeGreaterThan(80);
  });

  it("tells ChatGPT every tool needs the person signed in", async () => {
    const { tools } = await mcp<{ tools: (Tool & { _meta?: unknown })[] }>(await seedStore(), "tools/list");
    for (const t of tools) expect(t._meta, t.name).toEqual({ securitySchemes: [{ type: "oauth2", scopes: [] }] });
  });

  it("searches content in process", async () => {
    const tenant = await seedStore();
    const { results } = await tool<{ results: { chunk_id: string; work: { id: string }; assets: unknown[] }[] }>(tenant, "search_content", {
      query: "quantum research",
    });
    expect(results[0]).toMatchObject({ chunk_id: "w2-h", work: { id: "w2" } });
    expect(results[0]!.assets).toHaveLength(2);
  });

  it("finds amplifiers and never suggests someone who opted out", async () => {
    const tenant = await seedStore();
    const { amplifiers } = await tool<{ amplifiers: { id: string; reasons: unknown[] }[] }>(tenant, "find_amplifiers", { asset_id: "w3-youtube" });
    expect(amplifiers.map((a) => a.id)).toContain("m-sophie");
    expect(amplifiers.map((a) => a.id)).not.toContain("m-olive");
  });

  it("answers with a tool error while search is off", async () => {
    const tenant = await seedStore();
    expect(await toolError(tenant, "search_content", { query: "anything" }, false)).toMatch(/VOYAGE_API_KEY/);
  });

  it("gets an asset and an audience member", async () => {
    const tenant = await seedStore();
    expect(await tool(tenant, "get_asset", { asset_id: "w2-youtube" })).toMatchObject({ id: "w2-youtube", derivatives: [{ id: "w2-short" }] });
    expect(await tool(tenant, "get_audience_member", { audience_member_id: "m-sophie" })).toMatchObject({ name: "Sophie Sample", segment: "lp" });
    expect(await toolError(tenant, "get_asset", { asset_id: "nope" })).toBe("No asset nope");
  });

  it("lists related work and gaps", async () => {
    const tenant = await seedStore();
    const { related } = await tool<{ related: { id: string }[] }>(tenant, "related", { asset_id: "w3-youtube" });
    expect(related[0]!.id).toBe("w2");
    const gaps = await tool<Record<string, { id: string }[]>>(tenant, "list_gaps", { types: ["missing_platform", "not_contacted"] });
    expect(Object.keys(gaps).sort()).toEqual(["missing_platform", "not_contacted"]);
    expect(gaps.missing_platform!.map((w) => w.id)).toEqual(["w4", "w3"]);
  });

  it("updates tags and logs a contact", async () => {
    const tenant = await seedStore();
    const asset = await tool<{ needs_review: boolean; topics: { id: string }[] }>(tenant, "update_tags", {
      asset_id: "w3-youtube",
      tagged_by: "agent",
      topics: [{ id: "deeptech", confidence: 0.95 }],
    });
    expect(asset).toMatchObject({ needs_review: false, topics: [{ id: "deeptech" }] });
    expect(await toolError(tenant, "update_tags", { asset_id: "w3-youtube", topics: [{ id: "crypto" }] })).toMatch(/Unknown topic ids: crypto/);

    const member = await tool<{ days_since_contact: number; contacts: unknown[] }>(tenant, "log_contact", {
      audience_member_id: "m-nina",
      channel: "whatsapp",
    });
    expect(member).toMatchObject({ days_since_contact: 0, contacts: [{ channel: "whatsapp" }] });
    expect(await toolError(tenant, "log_contact", { audience_member_id: "m-olive" })).toMatch(/opted out/);
  });

  it("wraps the plays routes", async () => {
    const tenant = await keyedTenant();
    await tenant.db.run("INSERT INTO occasions (tenant_id, id, name, next_date) VALUES (?1, 'slush', 'Slush', ?2)", addDays(londonDate(), 10));
    const { occasions } = await tool<{ occasions: { name: string }[] }>(tenant, "list_occasions", { within_days: 366 });
    expect(occasions.map((o) => o.name)).toEqual(["Slush"]);

    const saved = await tool<{ plays: { id: string }[]; notification: { title: string } }>(tenant, "save_plays", {
      run_date: "2026-01-01",
      plays: [{ rung: "caught_up", headline: "All caught up", why_now: "Everything is out everywhere.", trigger: { kind: "none", label: "Nothing today" } }],
    });
    expect(saved.plays).toHaveLength(1);
    const playId = saved.plays[0]!.id;

    const listed = await tool<{ plays: { id: string }[] }>(tenant, "list_plays", { date: "2026-01-01" });
    expect(listed.plays.map((p) => p.id)).toContain(playId);

    const skipped = await tool(tenant, "skip_play", { play_id: playId, reason: "wrong_tone", note: "Too chirpy" });
    expect(skipped).toMatchObject({ id: playId, status: "skipped", skip_reason: "wrong_tone", skip_note: "Too chirpy" });
    expect(await toolError(tenant, "skip_play", { play_id: "nope", reason: "other" })).toMatch(/Not found/);
    const note = await tool<{ id: string }>(tenant, "add_note", { body: "Ask founders only once it's posted", play_id: playId });
    expect((await tool<{ notes: { body: string }[] }>(tenant, "list_notes", {})).notes.map((n) => n.body)).toEqual(["Ask founders only once it's posted"]);
    await tool(tenant, "forget_note", { note_id: note.id });
    expect((await tool<{ notes: unknown[] }>(tenant, "list_notes", {})).notes).toEqual([]);
  });

  it("keeps each tenant to its own store", async () => {
    await seedStore();
    const other = await keyedTenant();
    expect(await toolError(other, "get_asset", { asset_id: "w1-youtube" })).toBe("No asset w1-youtube");
    expect(await toolError(other, "log_contact", { audience_member_id: "m-nina" })).toBe("No audience member m-nina");
    expect((await tool<{ results: unknown[] }>(other, "search_content", { query: "quantum research" })).results).toEqual([]);
  });
});

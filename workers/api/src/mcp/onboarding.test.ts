import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ensureTenant, forTenant } from "../db/index.ts";
import { createKey } from "../keys/keys.ts";
import type { Onboarding } from "../onboarding/index.ts";
import { mcpRequest, rpcResult } from "../test/store-fixtures.ts";
import { handleMcp } from "./server.ts";

async function newSpace() {
  const tenantId = `org_test_${crypto.randomUUID().replaceAll("-", "")}`;
  await ensureTenant(env.DB, tenantId, "New Fund");
  const { key } = await createKey(forTenant(env.DB, tenantId), "test");
  return { tenantId, key };
}

type Space = Awaited<ReturnType<typeof newSpace>>;

const mcp = <T>(space: Space, method: string, params?: unknown) =>
  handleMcp({ env, tenantId: space.tenantId, request: mcpRequest(space.key, method, params), search: null }).then((r) => rpcResult<T>(r));

async function tool<T = unknown>(space: Space, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = await mcp<{ isError?: boolean; content: { text: string }[] }>(space, "tools/call", { name, arguments: args });
  if (result.isError) throw new Error(result.content[0]!.text);
  return JSON.parse(result.content[0]!.text) as T;
}

describe("onboarding over MCP", () => {
  it("offers an onboard prompt", async () => {
    const space = await newSpace();
    const { prompts } = await mcp<{ prompts: { name: string }[] }>(space, "prompts/list");
    expect(prompts.map((p) => p.name).sort()).toEqual(["noon_post", "onboard"]);
    const { messages } = await mcp<{ messages: { content: { text: string } }[] }>(space, "prompts/get", { name: "onboard" });
    expect(messages[0]!.content.text).toMatch(/get_onboarding/);
  });

  it("takes a new space from nothing to set up, step by step", async () => {
    const space = await newSpace();
    expect((await tool<Onboarding>(space, "get_onboarding")).next).toHaveLength(4);

    const added = await tool<number[]>(space, "execute", {
      code: `async () => {
        await day35.saveAnswer({ question_id: "shows", answer: "Fault Line, in English, weekly." });
        await day35.setVocabulary({
          shows: [{ label: "Fault Line", language: "en" }],
          topics: [{ label: "Deep tech", belongs: "Science-based startups." }],
          relationships: [{ label: "Guest" }],
        });
        const content = await day35.addContent({
          items: [{ title: "Episode 1", url: "https://open.spotify.com/episode/1", published_at: "2026-05-01", show: "fault_line" }],
        });
        const people = await day35.addAmplifiers({ items: [{ name: "Sam Sample", relationships: ["guest"] }] });
        return [content.added, people.added];
      }`,
    });
    expect(added).toEqual([1, 1]);

    const after = await tool<Onboarding>(space, "get_onboarding");
    expect(after.questions.find((q) => q.id === "shows")!.answer).toBe("Fault Line, in English, weekly.");
    expect(after.setup).toMatchObject({ answers: 1, shows: 1, topics: 1, relationships: 2, assets: 1, audience_members: 1 });
    expect(after.next).toEqual([expect.stringMatching(/^Ask the creator/)]);
  });

  it("answers a broken list with a tool error the agent can fix", async () => {
    const space = await newSpace();
    const result = await mcp<{ isError?: boolean; content: { text: string }[] }>(space, "tools/call", {
      name: "execute",
      arguments: { code: `async () => day35.setVocabulary({ topics: [{ label: "Sub", belongs: "x", parent_id: "nowhere" }] })` },
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toMatch(/nowhere/);
  });
});

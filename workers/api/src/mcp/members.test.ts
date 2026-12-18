import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { FakeWorkos, fakeUser } from "../auth/fake-workos.ts";
import { MEMBER_ROLE, OWNER_ROLE } from "../auth/workos.ts";
import { previewInvite } from "../members/invites.ts";
import { mcpRequest, rpcResult } from "../test/store-fixtures.ts";
import { seedTenant } from "../test/seed.ts";
import { handleMcp } from "./server.ts";

interface ToolResult {
  isError?: boolean;
  content: { text: string }[];
}

async function space() {
  const { tenantId } = await seedTenant("Fake Fund");
  const workos = new FakeWorkos();
  const owner = fakeUser();
  const member = fakeUser({ email: "sam@example.com", firstName: "Sam" });
  workos.users.set(owner.id, owner).set(member.id, member);
  workos.join(tenantId, owner.id, OWNER_ROLE);
  const membership = workos.join(tenantId, member.id, MEMBER_ROLE);

  const call = async (userId: string | undefined, name: string, args: Record<string, unknown> = {}) => {
    const request = mcpRequest(null, "tools/call", { name, arguments: args });
    return rpcResult<ToolResult>(await handleMcp({ env, tenantId, request, search: null, userId, workos }));
  };
  const ok = async <T>(name: string, args: Record<string, unknown> = {}) => {
    const result = await call(owner.id, name, args);
    if (result.isError) throw new Error(result.content[0]!.text);
    return JSON.parse(result.content[0]!.text) as T;
  };
  const script = (userId: string | undefined, code: string) => call(userId, "execute", { code });
  const run = async <T>(code: string) => {
    const result = await script(owner.id, code);
    if (result.isError) throw new Error(result.content[0]!.text);
    return JSON.parse(result.content[0]!.text) as T;
  };

  return { tenantId, workos, owner, member, membership, call, ok, script, run };
}

describe("members over MCP", () => {
  it("let the owner make, list and revoke a one-time invite", async () => {
    const { ok, run } = await space();
    const invite = await run<{ id: string; url: string }>(`async () => day35.createInvite({ label: "Sam" })`);
    expect(invite.url).toMatch(/^https:\/\/build40for40\.com\/day35\/join\/\?invite=[A-Za-z0-9_-]{43}$/);

    expect(await ok("list_invites")).toEqual({ invites: [{ id: invite.id, label: "Sam", created_at: expect.any(String), expires_at: expect.any(String) }] });
    await run(`async () => day35.revokeInvite({ invite_id: ${JSON.stringify(invite.id)} })`);
    expect(await previewInvite(env.DB, new URL(invite.url).searchParams.get("invite")!)).toBeNull();
  });

  it("let the owner list and remove members, but never themselves", async () => {
    const { tenantId, workos, owner, membership, ok, script, run } = await space();
    const { members } = await ok<{ members: { id: string; role: string; you: boolean }[] }>("list_members");
    expect(members.map((m) => [m.role, m.you])).toEqual([["owner", true], ["member", false]]);

    const ownerId = members.find((m) => m.you)!.id;
    expect((await script(owner.id, `async () => day35.removeMember({ member_id: ${JSON.stringify(ownerId)} })`)).content[0]!.text).toMatch(/owner can't be removed/);
    await run(`async () => day35.removeMember({ member_id: ${JSON.stringify(membership.id)} })`);
    expect((await workos.listMembers(tenantId)).map((m) => m.id)).toEqual([ownerId]);
  });

  it("refuse members and API keys", async () => {
    const { member, call, script } = await space();
    for (const name of ["list_members", "list_invites"]) {
      const asMember = await call(member.id, name);
      expect(asMember.isError).toBe(true);
      expect(asMember.content[0]!.text).toMatch(/Only the owner/);
      expect((await call(undefined, name)).content[0]!.text).toMatch(/API key can't/);
    }
    const create = `async () => day35.createInvite({ label: "Sam" })`;
    const asMember = await script(member.id, create);
    expect(asMember.isError).toBe(true);
    expect(asMember.content[0]!.text).toMatch(/day35.createInvite: Only the owner/);
    expect((await script(undefined, create)).content[0]!.text).toMatch(/API key can't/);
  });
});

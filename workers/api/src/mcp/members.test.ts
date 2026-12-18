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

  return { tenantId, workos, owner, member, membership, call, ok };
}

describe("member tools over MCP", () => {
  it("let the owner make, list and revoke a one-time invite", async () => {
    const { ok } = await space();
    const invite = await ok<{ id: string; url: string }>("create_invite", { label: "Sam" });
    expect(invite.url).toMatch(/^https:\/\/build40for40\.com\/day35\/join\/\?invite=[A-Za-z0-9_-]{43}$/);

    expect(await ok("list_invites")).toEqual({ invites: [{ id: invite.id, label: "Sam", created_at: expect.any(String), expires_at: expect.any(String) }] });
    await ok("revoke_invite", { invite_id: invite.id });
    expect(await previewInvite(env.DB, new URL(invite.url).searchParams.get("invite")!)).toBeNull();
  });

  it("let the owner list and remove members, but never themselves", async () => {
    const { tenantId, workos, owner, membership, ok, call } = await space();
    const { members } = await ok<{ members: { id: string; role: string; you: boolean }[] }>("list_members");
    expect(members.map((m) => [m.role, m.you])).toEqual([["owner", true], ["member", false]]);

    const ownerId = members.find((m) => m.you)!.id;
    expect((await call(owner.id, "remove_member", { member_id: ownerId })).content[0]!.text).toMatch(/owner can't be removed/);
    await ok("remove_member", { member_id: membership.id });
    expect((await workos.listMembers(tenantId)).map((m) => m.id)).toEqual([ownerId]);
  });

  it("refuse members and API keys", async () => {
    const { member, call } = await space();
    for (const name of ["list_members", "list_invites", "create_invite"]) {
      const asMember = await call(member.id, name);
      expect(asMember.isError).toBe(true);
      expect(asMember.content[0]!.text).toMatch(/Only the owner/);
      expect((await call(undefined, name)).content[0]!.text).toMatch(/API key can't/);
    }
  });
});

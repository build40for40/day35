import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { FakeWorkos, fakeUser } from "../auth/fake-workos.ts";
import { MEMBER_ROLE, OWNER_ROLE } from "../auth/workos.ts";
import { seedTenant } from "../test/seed.ts";
import { handleMembers } from "./routes.ts";

const BASE = "https://build40for40.com/day35/api";

async function space() {
  const { tenantId } = await seedTenant("Fake Fund");
  const workos = new FakeWorkos();
  const owner = fakeUser();
  const member = fakeUser({ email: "sam@example.com", firstName: "Sam" });
  workos.users.set(owner.id, owner).set(member.id, member);
  const ownership = workos.join(tenantId, owner.id, OWNER_ROLE);
  const membership = workos.join(tenantId, member.id, MEMBER_ROLE);
  workos.sessions.set("sealed_owner", { ok: true, user: owner, organizationId: tenantId, role: OWNER_ROLE });
  workos.sessions.set("sealed_member", { ok: true, user: member, organizationId: tenantId, role: MEMBER_ROLE });

  const call = (session: string, method: string, route: string, body?: unknown) =>
    handleMembers(
      new Request(`${BASE}${route}`, { method, headers: { Cookie: `day35_session=${session}` }, body: body === undefined ? undefined : JSON.stringify(body) }),
      route,
      env,
      workos,
    ).then((r) => r!);

  return { tenantId, workos, owner, ownership, membership, call };
}

interface Created {
  id: string;
  url: string;
}

describe("members", () => {
  it("lists the space's members for the owner", async () => {
    const { owner, ownership, membership, call } = await space();
    const response = await call("sealed_owner", "GET", "/members");
    expect(await response.json()).toEqual({
      members: [
        { id: ownership.id, user_id: owner.id, email: "host@example.com", name: "Robin Tester", role: "owner", joined_at: ownership.createdAt, you: true },
        { id: membership.id, user_id: membership.user.id, email: "sam@example.com", name: "Sam Tester", role: "member", joined_at: membership.createdAt, you: false },
      ],
    });
  });

  it("keeps members out of the owner's routes", async () => {
    const { call } = await space();
    for (const [method, route] of [["GET", "/members"], ["GET", "/invites"], ["POST", "/invites"]] as const) {
      expect((await call("sealed_member", method, route)).status).toBe(403);
    }
    expect((await call("sealed_nobody", "GET", "/members")).status).toBe(401);
  });

  it("removes a member, but never the owner or someone from another space", async () => {
    const { tenantId, workos, ownership, membership, call } = await space();
    const other = await space();

    expect((await call("sealed_owner", "DELETE", `/members/${ownership.id}`)).status).toBe(400);
    expect((await call("sealed_owner", "DELETE", `/members/${other.membership.id}`)).status).toBe(404);
    expect((await call("sealed_owner", "DELETE", `/members/${membership.id}`)).status).toBe(204);
    expect((await workos.listMembers(tenantId)).map((m) => m.id)).toEqual([ownership.id]);
  });
});

describe("invites", () => {
  it("creates a one-time link, lists it without its token and revokes it", async () => {
    const { call } = await space();
    const response = await call("sealed_owner", "POST", "/invites", { label: "Sam" });
    expect(response.status).toBe(201);
    const created = (await response.json()) as Created;
    expect(created.url).toMatch(/^https:\/\/build40for40\.com\/day35\/join\/\?invite=[A-Za-z0-9_-]{43}$/);

    const listed = (await (await call("sealed_owner", "GET", "/invites")).json()) as { invites: Record<string, unknown>[] };
    expect(listed.invites).toEqual([{ id: created.id, label: "Sam", created_at: expect.any(String), expires_at: expect.any(String) }]);

    expect((await call("sealed_owner", "DELETE", `/invites/${created.id}`)).status).toBe(204);
    expect((await call("sealed_owner", "DELETE", `/invites/${created.id}`)).status).toBe(404);
    expect(((await (await call("sealed_owner", "GET", "/invites")).json()) as { invites: unknown[] }).invites).toEqual([]);
  });

  it("previews an open link for anyone, and nothing once it's revoked", async () => {
    const { call } = await space();
    const { id, url } = (await (await call("sealed_owner", "POST", "/invites")).json()) as Created;
    const token = new URL(url).searchParams.get("invite")!;
    const preview = (route: string) => handleMembers(new Request(`${BASE}${route}`), route, env, null).then((r) => r!);

    expect(await (await preview(`/join/${token}`)).json()).toEqual({ tenant: { name: "Fake Fund" }, invited_by: "Robin", expires_at: expect.any(String) });
    await call("sealed_owner", "DELETE", `/invites/${id}`);
    expect((await preview(`/join/${token}`)).status).toBe(404);
    expect((await preview("/join/not-a-token")).status).toBe(404);
  });
});

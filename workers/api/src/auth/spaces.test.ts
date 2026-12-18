import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { lastSpace, rememberSpace } from "../db/index.ts";
import { seedTenant } from "../test/seed.ts";
import { FakeWorkos, fakeUser } from "./fake-workos.ts";
import { chooseOrganization, existingSpace, handleSpaces } from "./spaces.ts";
import { MEMBER_ROLE, OWNER_ROLE } from "./workos.ts";

const BASE = "https://build40for40.com/day35/api";

/** Someone who owns one space, was invited into another, and is in another app's organization too. */
async function twoSpaces() {
  const own = await seedTenant("Robin's space");
  const joined = await seedTenant("Fake Fund");
  const workos = new FakeWorkos();
  const user = fakeUser();
  workos.users.set(user.id, user);
  workos.join(own.tenantId, user.id, OWNER_ROLE);
  workos.memberships.set(user.id, [...workos.memberships.get(user.id)!, "org_from_another_app"]);
  workos.join(joined.tenantId, user.id, MEMBER_ROLE);
  workos.sessions.set("sealed_ok", { ok: true, user, organizationId: own.tenantId, role: OWNER_ROLE });

  const call = (method: string, route: string) =>
    handleSpaces(new Request(`${BASE}${route}`, { method, headers: { Cookie: "day35_session=sealed_ok" } }), route, env, workos).then((r) => r!);
  return { own: own.tenantId, joined: joined.tenantId, workos, user, call };
}

describe("spaces", () => {
  it("lists the person's spaces with their role, leaving other apps out", async () => {
    const { own, joined, call } = await twoSpaces();
    expect(await (await call("GET", "/spaces")).json()).toEqual({
      spaces: [
        { id: own, name: "Robin's space", role: "owner", current: true },
        { id: joined, name: "Fake Fund", role: "member", current: false },
      ],
    });
  });

  it("switches the session to another of their spaces and remembers it", async () => {
    const { joined, user, call } = await twoSpaces();
    const response = await call("POST", `/spaces/${joined}`);
    expect(response.status).toBe(204);
    expect(response.headers.get("Set-Cookie")).toContain(`day35_session=sealed_for_${joined};`);
    expect(await lastSpace(env.DB, user.id)).toBe(joined);
  });

  it("won't switch to a space they're not in, or when WorkOS refuses", async () => {
    const { joined, workos, call } = await twoSpaces();
    const elsewhere = await seedTenant();
    expect((await call("POST", `/spaces/${elsewhere.tenantId}`)).status).toBe(404);
    expect((await call("POST", "/spaces/org_from_another_app")).status).toBe(404);
    workos.refuseSwitch = true;
    expect((await call("POST", `/spaces/${joined}`)).status).toBe(401);
  });
});

describe("existingSpace", () => {
  it("opens the space used last, over the one WorkOS signed in to", async () => {
    const { own, joined, workos, user } = await twoSpaces();
    expect((await existingSpace(env.DB, workos, user.id, own))?.id).toBe(own);
    await rememberSpace(env.DB, user.id, joined);
    expect((await existingSpace(env.DB, workos, user.id, own))?.id).toBe(joined);
  });

  it("forgets the last space once they're removed from it", async () => {
    const { own, joined, workos, user } = await twoSpaces();
    await rememberSpace(env.DB, user.id, joined);
    const membership = (await workos.listMembers(joined)).find((m) => m.user.id === user.id)!;
    await workos.removeMember(joined, membership.id);
    expect((await existingSpace(env.DB, workos, user.id))?.id).toBe(own);
  });
});

describe("chooseOrganization", () => {
  it("picks the last space, then a space over another app's organization", async () => {
    const { own, joined, user } = await twoSpaces();
    const choose = chooseOrganization(env.DB);
    expect(await choose(user, ["org_from_another_app", own, joined])).toBe(own);
    await rememberSpace(env.DB, user.id, joined);
    expect(await choose(user, ["org_from_another_app", own, joined])).toBe(joined);
    expect(await choose(fakeUser(), ["org_from_another_app"])).toBe("org_from_another_app");
  });
});

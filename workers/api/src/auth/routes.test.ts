import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { getTenant, lastSpace, rememberSpace } from "../db/index.ts";
import { createKey } from "../keys/keys.ts";
import { createInvite } from "../members/invites.ts";
import { seedTenant } from "../test/seed.ts";
import { FakeWorkos, fakeUser } from "./fake-workos.ts";
import { handleAuth } from "./routes.ts";

const BASE = "https://build40for40.com/day35/api";

const call = (workos: FakeWorkos | null, route: string, init: RequestInit = {}) =>
  handleAuth(new Request(`${BASE}${route}`, init), route.split("?")[0]!, env, workos).then((r) => r!);

function signInCode(workos: FakeWorkos, organizationId?: string) {
  const user = fakeUser();
  workos.codes.set("code_1", { user, organizationId, refreshToken: "refresh_1", sealedSession: `sealed_signed_in_${organizationId}`, sessionId: "session_test" });
  return user;
}

const callback = (workos: FakeWorkos, state = "state_1", cookies = "") =>
  call(workos, `/auth/callback?code=code_1&state=${state}`, { headers: { Cookie: `day35_auth_state=state_1${cookies}` } });

describe("sign-in", () => {
  it("sends the browser to AuthKit with a state cookie", async () => {
    const response = await call(new FakeWorkos(), "/auth/login");
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("Location")!);
    expect(location.searchParams.get("redirect_uri")).toBe(`${BASE}/auth/callback`);
    expect(response.headers.get("Set-Cookie")).toContain(`day35_auth_state=${location.searchParams.get("state")}; Path=/day35/api/auth;`);
  });

  it("answers 503 while the WorkOS secrets are missing", async () => {
    expect((await call(null, "/auth/login")).status).toBe(503);
    expect((await exports.default.fetch(`${BASE}/auth/login`)).status).toBe(503);
  });

  it("refuses a callback whose state doesn't match", async () => {
    const workos = new FakeWorkos();
    signInCode(workos);
    expect((await callback(workos, "state_forged")).status).toBe(400);
  });

  it("gives a first-time user an organization, a tenant and a session", async () => {
    const workos = new FakeWorkos();
    const user = signInCode(workos);

    const response = await callback(workos);
    const [org] = workos.created;
    expect(org?.name).toBe("Robin's space");
    expect(workos.admins).toEqual([{ organizationId: org!.id, userId: user.id }]);
    expect(await getTenant(env.DB, org!.id)).toMatchObject({ id: org!.id, name: "Robin's space" });

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://build40for40.com/day35/start/");
    const cookies = response.headers.getSetCookie();
    expect(cookies).toContain(`day35_session=sealed_for_${org!.id}; Path=/day35; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`);
    expect(cookies.some((c) => c.startsWith("day35_auth_state=;") && c.includes("Max-Age=0"))).toBe(true);
  });

  it("keeps a returning user in their tenant", async () => {
    const { tenantId } = await seedTenant();
    const workos = new FakeWorkos();
    signInCode(workos, tenantId);

    const response = await callback(workos);
    expect(workos.created).toEqual([]);
    expect(response.headers.getSetCookie()).toContain(`day35_session=sealed_signed_in_${tenantId}; Path=/day35; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`);
  });

  it("finds the tenant among the user's memberships, skipping other apps' organizations", async () => {
    const { tenantId } = await seedTenant();
    const workos = new FakeWorkos();
    const user = signInCode(workos, "org_from_another_app");
    workos.memberships.set(user.id, ["org_from_another_app", tenantId]);

    const response = await callback(workos);
    expect(workos.created).toEqual([]);
    expect(response.headers.getSetCookie()[0]).toContain(`day35_session=sealed_for_${tenantId};`);
  });

  it("signs someone WorkOS asks to pick an organization in to the space they used last", async () => {
    const own = await seedTenant();
    const joined = await seedTenant();
    const workos = new FakeWorkos();
    const user = fakeUser();
    workos.join(own.tenantId, user.id, "admin");
    workos.join(joined.tenantId, user.id, "member");
    await rememberSpace(env.DB, user.id, joined.tenantId);
    workos.selections.set("code_1", { user, organizationIds: ["org_from_another_app", own.tenantId, joined.tenantId] });

    const response = await callback(workos);
    expect(workos.created).toEqual([]);
    expect(response.headers.getSetCookie()).toContain(`day35_session=sealed_signed_in_${joined.tenantId}; Path=/day35; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`);
    expect(await lastSpace(env.DB, user.id)).toBe(joined.tenantId);
  });

  it("remembers a well-formed invite through sign-in", async () => {
    const token = "a".repeat(43);
    expect((await call(new FakeWorkos(), `/auth/login?invite=${token}`)).headers.getSetCookie()).toContain(
      `day35_invite=${token}; Path=/day35/api/auth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
    );
    expect((await call(new FakeWorkos(), "/auth/login?invite=x;Path=/")).headers.getSetCookie()).toContain(
      "day35_invite=; Path=/day35/api/auth; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
    );
  });

  it("joins a new user to the invite's tenant instead of making them a space", async () => {
    const { tenantId, db } = await seedTenant();
    const { token } = await createInvite(db, fakeUser(), "Sam");
    const workos = new FakeWorkos();
    const user = signInCode(workos);

    const response = await callback(workos, "state_1", `; day35_invite=${token}`);
    expect(workos.created).toEqual([]);
    expect((await workos.listMembers(tenantId)).map((m) => [m.user.id, m.role])).toEqual([[user.id, "member"]]);
    expect(response.headers.get("Location")).toBe("https://build40for40.com/day35/plays/");
    expect(response.headers.getSetCookie()).toContain(`day35_session=sealed_for_${tenantId}; Path=/day35; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`);
  });

  it("sends someone back to the join page when the invite has gone", async () => {
    const workos = new FakeWorkos();
    signInCode(workos);
    const token = "b".repeat(43);

    const response = await callback(workos, "state_1", `; day35_invite=${token}`);
    expect(workos.created).toEqual([]);
    expect(response.headers.get("Location")).toBe(`https://build40for40.com/day35/join/?invite=${token}&error=invite`);
    expect(response.headers.getSetCookie().some((c) => c.startsWith("day35_session="))).toBe(false);
  });

  it("signs out through WorkOS and clears the cookie", async () => {
    const response = await call(new FakeWorkos(), "/auth/logout", { method: "POST", headers: { Cookie: "day35_session=sealed_ok" } });
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe(`https://auth.example.com/logout?return_to=${encodeURIComponent("https://build40for40.com/day35/plays/")}`);
    expect(response.headers.get("Set-Cookie")).toContain("day35_session=; Path=/day35; Max-Age=0");
  });
});

describe("/me", () => {
  it("shows the signed-in user and their tenant", async () => {
    const { tenantId } = await seedTenant("Fake Fund");
    const workos = new FakeWorkos();
    const user = fakeUser();
    workos.sessions.set("sealed_ok", { ok: true, user, organizationId: tenantId, role: "admin" });

    const response = await call(workos, "/me", { headers: { Cookie: "day35_session=sealed_ok" } });
    expect(await response.json()).toEqual({
      user: { id: user.id, email: "host@example.com", first_name: "Robin", last_name: "Tester" },
      role: "owner",
      tenant: { id: tenantId, name: "Fake Fund" },
      setup: { answers: 0, shows: 2, topics: 2, relationships: 3, assets: 0, audience_members: 0, api_keys: 0 },
    });
  });

  it("shows the tenant behind an API key", async () => {
    const { tenantId, db } = await seedTenant("Fake Fund");
    const { key } = await createKey(db, "Agent");

    const response = await call(new FakeWorkos(), "/me", { headers: { Authorization: `Bearer ${key}` } });
    expect(await response.json()).toMatchObject({ user: null, role: null, tenant: { id: tenantId, name: "Fake Fund" }, setup: { api_keys: 1 } });
  });
});

describe("/keys", () => {
  it("needs a signed-in person, not a key", async () => {
    const { tenantId, db } = await seedTenant();
    const { key } = await createKey(db, "Agent");
    const workos = new FakeWorkos();
    workos.sessions.set("sealed_ok", { ok: true, user: fakeUser(), organizationId: tenantId });

    expect((await call(workos, "/keys", { headers: { Authorization: `Bearer ${key}` } })).status).toBe(401);
    const listed = await call(workos, "/keys", { headers: { Cookie: "day35_session=sealed_ok" } });
    expect(listed.status).toBe(200);
    expect(((await listed.json()) as { keys: unknown[] }).keys).toHaveLength(1);
  });
});

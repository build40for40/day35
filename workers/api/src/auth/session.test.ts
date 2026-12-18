import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createKey, revokeKey } from "../keys/keys.ts";
import { seedTenant } from "../test/seed.ts";
import { FakeWorkos, fakeUser } from "./fake-workos.ts";
import { requireTenant, withSession } from "./session.ts";

const STORE_URL = "https://build40for40.com/day35/api/search/content";

const withKey = (key: string, init: RequestInit = {}) => new Request(STORE_URL, { ...init, headers: { Authorization: `Bearer ${key}` } });
const withCookie = (sealed: string, init: RequestInit & { origin?: string } = {}) =>
  new Request(STORE_URL, { ...init, headers: { Cookie: `other=1; day35_session=${sealed}`, ...(init.origin ? { Origin: init.origin } : {}) } });

describe("requireTenant", () => {
  it("resolves an API key to its tenant and records the use", async () => {
    const { tenantId, db } = await seedTenant();
    const { id, key } = await createKey(db, "Import bridge");

    expect(await requireTenant(withKey(key), env, new FakeWorkos())).toEqual({ tenantId });
    const row = await db.first<{ last_used_at: string | null }>("SELECT last_used_at FROM api_keys WHERE tenant_id = ?1 AND id = ?2", id);
    expect(row?.last_used_at).not.toBeNull();
  });

  it("answers 401 for an unknown or revoked key", async () => {
    const { db } = await seedTenant();
    const { id, key } = await createKey(db, "Old bridge");
    await revokeKey(db, id);

    expect(((await requireTenant(withKey(key), env, new FakeWorkos())) as Response).status).toBe(401);
    expect(((await requireTenant(withKey("d35_nope"), env, new FakeWorkos())) as Response).status).toBe(401);
  });

  it("accepts keys even while sign-in is switched off", async () => {
    const { tenantId, db } = await seedTenant();
    const { key } = await createKey(db, "Agent");
    expect(await requireTenant(withKey(key), env, null)).toEqual({ tenantId });
  });

  it("resolves a session cookie to its organization", async () => {
    const { tenantId } = await seedTenant();
    const workos = new FakeWorkos();
    workos.sessions.set("sealed_ok", { ok: true, user: fakeUser(), organizationId: tenantId });

    expect(await requireTenant(withCookie("sealed_ok"), env, workos)).toEqual({ tenantId });
  });

  it("answers 401 without credentials or with a dead session", async () => {
    const workos = new FakeWorkos();
    expect(((await requireTenant(new Request(STORE_URL), env, workos)) as Response).status).toBe(401);
    expect(((await requireTenant(withCookie("sealed_gone"), env, workos)) as Response).status).toBe(401);
  });

  it("answers 503 for a session while the WorkOS secrets are missing", async () => {
    expect(((await requireTenant(withCookie("sealed_ok"), env, null)) as Response).status).toBe(503);
    expect(((await requireTenant(new Request(STORE_URL), env, null)) as Response).status).toBe(503);
  });

  it("refuses a cookie write from another origin", async () => {
    const { tenantId } = await seedTenant();
    const workos = new FakeWorkos();
    workos.sessions.set("sealed_ok", { ok: true, user: fakeUser(), organizationId: tenantId });

    const request = withCookie("sealed_ok", { method: "POST", origin: "https://elsewhere.build40for40.com" });
    expect(((await requireTenant(request, env, workos)) as Response).status).toBe(403);
    expect(await requireTenant(withCookie("sealed_ok", { method: "POST", origin: "https://build40for40.com" }), env, workos)).toEqual({ tenantId });
  });

  it("sends a refreshed session back on the response", async () => {
    const { tenantId } = await seedTenant();
    const workos = new FakeWorkos();
    workos.sessions.set("sealed_expired", { ok: true, user: fakeUser(), organizationId: tenantId, sealedSession: "sealed_fresh" });
    const request = withCookie("sealed_expired");

    expect(await requireTenant(request, env, workos)).toEqual({ tenantId });
    const response = withSession(request, Response.json({ ok: true }));
    expect(response.headers.get("Set-Cookie")).toContain("day35_session=sealed_fresh; Path=/day35;");
    expect(withSession(new Request(STORE_URL), Response.json({})).headers.get("Set-Cookie")).toBeNull();
  });

  it("leaves a session the response sets itself, like a space switch, alone", async () => {
    const { tenantId } = await seedTenant();
    const workos = new FakeWorkos();
    workos.sessions.set("sealed_expired", { ok: true, user: fakeUser(), organizationId: tenantId, sealedSession: "sealed_fresh" });
    const request = withCookie("sealed_expired");
    await requireTenant(request, env, workos);

    const switched = new Response(null, { status: 204, headers: { "Set-Cookie": "day35_session=sealed_switched; Path=/day35" } });
    expect(withSession(request, switched).headers.getSetCookie()).toEqual(["day35_session=sealed_switched; Path=/day35"]);
  });
});

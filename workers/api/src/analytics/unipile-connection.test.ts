import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { call, keyedTenant, type StoreTenant } from "../test/store-fixtures.ts";
import { collectTenant } from "./collect.ts";
import { createRegistry, defaultRegistry } from "./registry.ts";
import { decryptSecret } from "./secrets.ts";
import { FAKE_POST_PAGE, OPEN_ROBOTS } from "./test-fixtures.ts";
import { insertAsset } from "./test-helpers.ts";
import { handleAnalytics, type AnalyticsEnv } from "./routes.ts";
import { publicPage } from "./sources/public-page.ts";
import { unipile } from "./sources/unipile.ts";

const KEY = "fake-unipile-key-123";
const ENC_KEY = (env as unknown as AnalyticsEnv).ANALYTICS_KEY_ENCRYPTION_KEY!;
const GOOD = { dsn: "api9.unipile.com:13999", api_key: KEY, account_id: "acct_fake01" };
const POST_URL = "https://www.linkedin.com/posts/fake-person_a-fake-post-activity-7000000000000000001-abcd";
const NOW = () => new Date("2026-12-18T10:00:30.000Z");

type Seen = { url: string; key: string | null }[];
/** A Unipile that knows one key and one account; anything else is refused. */
function fakeUnipile(over: { status?: number; post?: unknown } = {}) {
  const seen: Seen = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, key: new Headers(init?.headers).get("X-API-KEY") });
    if (url.startsWith("https://www.linkedin.com/robots.txt")) return new Response(OPEN_ROBOTS, { headers: { "Content-Type": "text/plain" } });
    if (url === POST_URL) return new Response(FAKE_POST_PAGE, { headers: { "Content-Type": "text/html" } });
    if (!url.startsWith("https://api9.unipile.com:13999/api/v1/")) return new Response("", { status: 404 });
    if (over.status) return new Response("nope", { status: over.status });
    if (new Headers(init?.headers).get("X-API-KEY") !== KEY) return new Response("", { status: 401 });
    if (url.includes("/accounts/")) return url.endsWith("/accounts/acct_fake01") ? Response.json({ id: "acct_fake01" }) : new Response("", { status: 404 });
    return Response.json(over.post ?? { impressions_counter: 1000, reaction_counter: 50, repost_counter: 4 });
  }) as typeof fetch;
  return { fetch: fetchFn, seen };
}

const put = (t: StoreTenant, body: unknown, fetchFn: typeof fetch, routeEnv: AnalyticsEnv = env as unknown as AnalyticsEnv) =>
  handleAnalytics(new Request("https://x.test/day35/api/analytics/connections/unipile", { method: "PUT", body: JSON.stringify(body) }), "/analytics/connections/unipile", routeEnv, t.tenantId, { fetch: fetchFn, now: NOW }) as Promise<Response>;
const verb = (t: StoreTenant, method: string) =>
  handleAnalytics(new Request("https://x.test/x", { method }), "/analytics/connections/unipile", env as unknown as AnalyticsEnv, t.tenantId) as Promise<Response>;

describe("/analytics/connections/unipile", () => {
  it("needs a key or session", async () => {
    for (const method of ["GET", "PUT", "DELETE"]) expect((await call(null, method, "/analytics/connections/unipile", method === "PUT" ? GOOD : undefined)).status).toBe(401);
  });

  it("starts disconnected", async () => {
    const t = await keyedTenant();
    expect(await (await call(t.key, "GET", "/analytics/connections/unipile")).json()).toEqual({ connected: false, dsn_host: null, account_id: null, updated_at: null, saving_enabled: true });
  });

  it("checks the credentials with one Unipile call, saves them encrypted, and never gives the key back", async () => {
    const t = await keyedTenant();
    const fake = fakeUnipile();
    const response = await put(t, GOOD, fake.fetch);
    expect(response.status).toBe(200);
    expect(fake.seen).toEqual([{ url: "https://api9.unipile.com:13999/api/v1/accounts/acct_fake01", key: KEY }]);
    const state = await response.json();
    expect(state).toEqual({ connected: true, dsn_host: "api9.unipile.com:13999", account_id: "acct_fake01", updated_at: "2026-12-18T10:00:30.000Z", saving_enabled: true });
    expect(JSON.stringify(state)).not.toContain(KEY);

    const viaGet = await call(t.key, "GET", "/analytics/connections/unipile");
    expect(await viaGet.text()).not.toContain(KEY);

    const stored = await t.db.first<{ api_key_enc: string }>("SELECT api_key_enc FROM unipile_connections WHERE tenant_id = ?1");
    expect(stored!.api_key_enc).not.toContain(KEY);
    expect(await decryptSecret(stored!.api_key_enc, ENC_KEY, t.tenantId)).toBe(KEY);
  });

  it("replaces an existing connection, and DELETE removes it", async () => {
    const t = await keyedTenant();
    await put(t, GOOD, fakeUnipile().fetch);
    expect((await put(t, { ...GOOD, dsn: "https://api9.unipile.com:13999" }, fakeUnipile().fetch)).status).toBe(200);
    expect((await t.db.all("SELECT 1 FROM unipile_connections WHERE tenant_id = ?1")).length).toBe(1);
    expect(await (await verb(t, "DELETE")).json()).toMatchObject({ connected: false, account_id: null });
    expect(await (await verb(t, "GET")).json()).toMatchObject({ connected: false });
    expect(await verb(t, "POST")).toBeNull();
  });

  it("rejects an address that isn't Unipile's before making any request (SSRF)", async () => {
    const t = await keyedTenant();
    for (const dsn of ["evil.test", "127.0.0.1:8080", "api9.unipile.com.evil.test", "http://api9.unipile.com", "unipile.com", "api9.unipile.com/x", "169.254.169.254"]) {
      const fake = fakeUnipile();
      expect((await put(t, { ...GOOD, dsn }, fake.fetch)).status, dsn).toBe(400);
      expect(fake.seen, dsn).toEqual([]);
    }
    expect(await (await verb(t, "GET")).json()).toMatchObject({ connected: false });
  });

  it("validates the account id and key shape, and takes no tenant id from the body", async () => {
    const t = await keyedTenant();
    const fake = fakeUnipile();
    for (const bad of [{ ...GOOD, account_id: "a/b" }, { ...GOOD, account_id: "x" }, { ...GOOD, api_key: "short" }, { ...GOOD, api_key: "has space in it" }, { ...GOOD, tenant_id: "other" }, { dsn: GOOD.dsn }, {}]) {
      expect((await put(t, bad, fake.fetch)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await put(t, "not json" as never, fake.fetch)).status).toBe(400);
    expect(fake.seen).toEqual([]);
  });

  it("says plainly when the credentials don't work, and saves nothing", async () => {
    const t = await keyedTenant();
    const bad = await put(t, { ...GOOD, api_key: "wrong-key-value" }, fakeUnipile().fetch);
    expect(bad.status).toBe(400);
    const msg = JSON.stringify(await bad.json());
    expect(msg).toContain("didn't accept that API key");
    expect(msg).not.toContain("wrong-key-value");
    const noAccount = await put(t, { ...GOOD, account_id: "acct_other9" }, fakeUnipile().fetch);
    expect(noAccount.status).toBe(400);
    expect(JSON.stringify(await noAccount.json())).toContain("doesn't know that account id");
    expect((await put(t, GOOD, fakeUnipile({ status: 500 }).fetch)).status).toBe(502);
    const unreachable = (async () => {
      throw new Error("down");
    }) as unknown as typeof fetch;
    expect((await put(t, GOOD, unreachable)).status).toBe(502);
    expect(await (await verb(t, "GET")).json()).toMatchObject({ connected: false });
  });

  it("is off, not broken, while the encryption secret is missing", async () => {
    const t = await keyedTenant();
    const fake = fakeUnipile();
    expect((await put(t, GOOD, fake.fetch, { DB: env.DB })).status).toBe(503);
    expect((await put(t, GOOD, fake.fetch, { DB: env.DB, ANALYTICS_KEY_ENCRYPTION_KEY: "short" })).status).toBe(503);
    expect(fake.seen).toEqual([]);
  });

  it("keeps each tenant's connection to itself", async () => {
    const a = await keyedTenant("Fund A");
    const b = await keyedTenant("Fund B");
    await put(a, GOOD, fakeUnipile().fetch);
    expect(await (await call(b.key, "GET", "/analytics/connections/unipile")).json()).toMatchObject({ connected: false });
    await verb(b, "DELETE");
    expect(await (await call(a.key, "GET", "/analytics/connections/unipile")).json()).toMatchObject({ connected: true });
    // A ciphertext moved to another tenant's row is useless there.
    const stored = await a.db.first<{ api_key_enc: string }>("SELECT api_key_enc FROM unipile_connections WHERE tenant_id = ?1");
    expect(await decryptSecret(stored!.api_key_enc, ENC_KEY, b.tenantId)).toBeNull();
  });
});

describe("collecting LinkedIn numbers through a tenant's own connection", () => {
  const registry = createRegistry([unipile, publicPage]);

  async function linkedinTenant(name?: string) {
    const t = await keyedTenant(name);
    await insertAsset(t.db, { id: "li1", platform: "linkedin", kind: "post", show: null, url: POST_URL });
    return t;
  }

  it("without a connection the asset is not_connected and no call goes to Unipile", async () => {
    const t = await linkedinTenant();
    const fake = fakeUnipile();
    const summary = await collectTenant(t.db, { trigger: "manual", registry: createRegistry([unipile]), fetch: fake.fetch, now: NOW, encryptionKey: ENC_KEY });
    expect(summary.results).toMatchObject([{ asset_id: "li1", outcome: "not_available", reason: "not_connected" }]);
    expect(fake.seen).toEqual([]);
  });

  it("beats the public page per metric and lets it fill the gaps, recording both sources", async () => {
    const t = await linkedinTenant();
    const fake = fakeUnipile({ post: { impressions_counter: 1000, reaction_counter: 50, repost_counter: 4 } });
    expect((await put(t, GOOD, fake.fetch)).status).toBe(200);
    const summary = await collectTenant(t.db, { trigger: "manual", registry, fetch: fake.fetch, now: NOW, encryptionKey: ENC_KEY });
    expect(summary.results).toEqual([{ asset_id: "li1", outcome: "updated", sources: ["unipile", "public-page"] }]);
    // The public page says 41 likes and 7 comments. Unipile's 50 likes win, its views and shares are new, and the comment count only the page has fills in.
    expect(await t.db.first("SELECT views, likes, comments, shares, metrics_source FROM assets WHERE tenant_id = ?1 AND id = 'li1'")).toEqual({ views: 1000, likes: 50, comments: 7, shares: 4, metrics_source: "unipile,public-page" });
    // Every Unipile call used this tenant's decrypted key.
    expect(fake.seen.filter((s) => s.url.includes("unipile.com") && s.url.includes("/posts/")).every((s) => s.key === KEY)).toBe(true);
  });

  it("falls back to the public page when Unipile fails, and a stored key that can't be decrypted counts as not connected", async () => {
    const t = await linkedinTenant();
    await put(t, GOOD, fakeUnipile().fetch);
    const failing = fakeUnipile({ status: 429 });
    const summary = await collectTenant(t.db, { trigger: "manual", registry, fetch: failing.fetch, now: NOW, encryptionKey: ENC_KEY, force: true });
    expect(summary.results).toEqual([{ asset_id: "li1", outcome: "updated", sources: ["public-page"] }]);

    const t2 = await linkedinTenant();
    await put(t2, GOOD, fakeUnipile().fetch);
    const fake = fakeUnipile();
    const wrongKey = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => 31 + i)));
    const s2 = await collectTenant(t2.db, { trigger: "manual", registry: createRegistry([unipile]), fetch: fake.fetch, now: NOW, encryptionKey: wrongKey });
    expect(s2.results).toMatchObject([{ outcome: "not_available", reason: "not_connected" }]);
    expect(fake.seen).toEqual([]);
  });

  it("uses only the tenant's own account, and connecting makes waiting assets due again", async () => {
    const a = await linkedinTenant("Fund A");
    const b = await linkedinTenant("Fund B");
    const fake = fakeUnipile();
    await collectTenant(a.db, { trigger: "manual", registry: createRegistry([unipile]), fetch: fake.fetch, now: NOW, encryptionKey: ENC_KEY });
    expect(await a.db.first("SELECT reason FROM metric_status WHERE tenant_id = ?1")).toEqual({ reason: "not_connected" });
    await put(a, GOOD, fake.fetch);
    expect(await a.db.first("SELECT 1 FROM metric_status WHERE tenant_id = ?1")).toBeNull();

    fake.seen.length = 0;
    await collectTenant(a.db, { trigger: "manual", registry: createRegistry([unipile]), fetch: fake.fetch, now: NOW, encryptionKey: ENC_KEY });
    const bRun = await collectTenant(b.db, { trigger: "manual", registry: createRegistry([unipile]), fetch: fake.fetch, now: NOW, encryptionKey: ENC_KEY });
    expect(bRun.results).toMatchObject([{ outcome: "not_available", reason: "not_connected" }]);
    expect(fake.seen.filter((s) => s.url.includes("unipile.com") && s.url.includes("/posts/"))).toHaveLength(1);
  });

  it("ships in the default registry for LinkedIn only", () => {
    expect(defaultRegistry.forPlatform("linkedin").map((s) => s.id)).toEqual(["unipile", "public-page"]);
    expect(defaultRegistry.forPlatform("youtube").map((s) => s.id)).toEqual(["public-page"]);
  });
});

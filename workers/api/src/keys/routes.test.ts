import { describe, expect, it } from "vitest";
import { seedTenant } from "../test/seed.ts";
import { hashKey } from "./keys.ts";
import { handleKeys } from "./routes.ts";

const BASE = "https://build40for40.com/day35/api";

const call = (db: Awaited<ReturnType<typeof seedTenant>>["db"], method: string, route: string, body?: unknown) =>
  handleKeys(new Request(`${BASE}${route}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), route, db).then((r) => r!);

interface Created {
  id: string;
  name: string;
  key: string;
}

describe("API keys", () => {
  it("creates a key, shows it once and stores only its hash", async () => {
    const { db } = await seedTenant();
    const response = await call(db, "POST", "/keys", { name: "Import bridge" });
    expect(response.status).toBe(201);
    const created = (await response.json()) as Created;
    expect(created.key).toMatch(/^d35_[A-Za-z0-9_-]{43}$/);

    const row = await db.first<{ key_hash: string }>("SELECT key_hash FROM api_keys WHERE tenant_id = ?1 AND id = ?2", created.id);
    expect(row?.key_hash).toBe(await hashKey(created.key));
    expect(row?.key_hash).not.toContain(created.key);
  });

  it("lists the tenant's live keys without secrets", async () => {
    const { db } = await seedTenant();
    const other = await seedTenant();
    await call(db, "POST", "/keys", { name: "Agent" });
    await call(other.db, "POST", "/keys", { name: "Someone else's" });

    const { keys } = (await (await call(db, "GET", "/keys")).json()) as { keys: Record<string, unknown>[] };
    expect(keys).toHaveLength(1);
    expect(Object.keys(keys[0]!).sort()).toEqual(["created_at", "id", "last_used_at", "name"]);
  });

  it("revokes a key once, and only the tenant's own", async () => {
    const { db } = await seedTenant();
    const other = await seedTenant();
    const { id } = (await (await call(db, "POST", "/keys", { name: "Agent" })).json()) as Created;

    expect((await call(other.db, "DELETE", `/keys/${id}`)).status).toBe(404);
    expect((await call(db, "DELETE", `/keys/${id}`)).status).toBe(204);
    expect((await call(db, "DELETE", `/keys/${id}`)).status).toBe(404);
    expect(((await (await call(db, "GET", "/keys")).json()) as { keys: unknown[] }).keys).toEqual([]);
  });

  it("wants a name", async () => {
    const { db } = await seedTenant();
    expect((await call(db, "POST", "/keys", { name: " " })).status).toBe(400);
    expect((await call(db, "POST", "/keys")).status).toBe(400);
  });
});

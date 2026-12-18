import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { seedTenant } from "../test/seed.ts";
import { createSearch, handleSearch } from "./index.ts";
import { fakeServices, seedWork } from "./test-fixtures.ts";

const post = (body: unknown) =>
  new Request("https://build40for40.com/day35/api/search", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

async function setup() {
  const { tenantId, db } = await seedTenant();
  const services = fakeServices();
  await seedWork(db, services.vectors, {
    id: "w-1",
    title: "Zorblax story",
    chunks: [{ id: "c-1", text: "How Zorblax raised its round." }],
  });
  return { tenantId, services };
}

describe("handleSearch", () => {
  it("answers content and audience searches for the tenant it's given", async () => {
    const { tenantId, services } = await setup();

    const content = await handleSearch(post({ query: "Zorblax" }), "/search/content", env, tenantId, services);
    expect(content!.status).toBe(200);
    expect(await content!.json()).toMatchObject({ query: "Zorblax", results: [{ chunk_id: "c-1" }] });

    const audience = await handleSearch(post({ query: "Zorblax" }), "/search/audience", env, tenantId, services);
    expect(await audience!.json()).toEqual({ amplifiers: [] });
  });

  it("leaves other routes alone", async () => {
    const { tenantId, services } = await setup();
    expect(await handleSearch(post({}), "/plays", env, tenantId, services)).toBeNull();
  });

  it("rejects bad requests", async () => {
    const { tenantId, services } = await setup();
    const get = new Request("https://build40for40.com/day35/api/search/content");

    expect((await handleSearch(get, "/search/content", env, tenantId, services))!.status).toBe(405);
    expect((await handleSearch(post("{"), "/search/content", env, tenantId, services))!.status).toBe(400);
    expect((await handleSearch(post({ query: "" }), "/search/content", env, tenantId, services))!.status).toBe(400);
    expect((await handleSearch(post({ limit: 5 }), "/search/audience", env, tenantId, services))!.status).toBe(400);
    expect((await handleSearch(post({ asset_id: "nope" }), "/search/audience", env, tenantId, services))!.status).toBe(404);
  });
});

describe("createSearch", () => {
  it("runs searches without HTTP", async () => {
    const { tenantId, services } = await setup();
    const search = createSearch({ db: env.DB, ...services });

    const { results } = await search.content(tenantId, { query: "Zorblax", filters: { show: "test_show" } });
    expect(results.map((r) => r.chunk_id)).toEqual(["c-1"]);
  });
});

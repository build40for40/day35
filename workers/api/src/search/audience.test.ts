import { describe, expect, it } from "vitest";
import { seedTenant } from "../test/seed.ts";
import { contactGap, searchAudience } from "./audience.ts";
import { SearchError } from "./deps.ts";
import { fakeServices, mention, seedMember, seedWork } from "./test-fixtures.ts";
import { memberVectorId } from "./vectors.ts";

const daysAgo = (days: number) => new Date(Date.parse("2026-12-18T09:00:00Z") - days * 86_400_000).toISOString();

async function setup() {
  const { db } = await seedTenant();
  const services = fakeServices();
  await seedWork(db, services.vectors, {
    id: "w-ep",
    title: "Backing deep tech",
    platforms: ["youtube", "spotify"],
    topics: ["fundraising"],
    audience_segments: ["lp"],
    guest: "Ada Example",
    keywords: ["Zorblax"],
    chunks: [{ id: "h", kind: "header", text: "Backing deep tech · raising money from investors" }],
  });
  await mention(db, "w-ep-youtube", "Ada Example", "guest", "m-guest");
  await mention(db, "w-ep-spotify", "Zorblax", "mentioned", null, "company");

  const members = [
    { id: "m-guest", name: "Ada Example", segment: "founder", languages: ["en"], card: "founder raising money" },
    { id: "m-topic", name: "Bo Sample", segment: "talent", languages: ["en", "fr"], topics: [["fundraising", 1]] as [string, number][], last_contacted_at: daysAgo(60) },
    {
      id: "m-lp",
      name: "Cy Placeholder",
      segment: "lp",
      relationships: ["lp"],
      owned_channels: [{ type: "newsletter", name: "The Fake Letter", audience_size: 4000 }],
      last_contacted_at: daysAgo(5),
    },
    { id: "m-org", name: "Di Fixture", segment: "enthusiast", organisation: "Zorblax Robotics" },
    { id: "m-optout", name: "Ed Nobody", segment: "lp", topics: [["fundraising", 1]] as [string, number][], consent: "opted_out" },
    { id: "m-fr", name: "Flo Exemple", segment: "lp", languages: ["fr"] },
  ];
  for (const member of members) await seedMember(db, services.vectors, member);
  return { db, services };
}

describe("searchAudience", () => {
  it("scores members for an asset and gives the reasons behind each score", async () => {
    const { db, services } = await setup();
    const { amplifiers } = await searchAudience(db, services, { asset_id: "w-ep-spotify" });
    const byId = new Map(amplifiers.map((a) => [a.id, a]));
    const signals = (id: string) => byId.get(id)?.reasons.map((r) => r.signal).sort();

    expect(amplifiers[0]!.id).toBe("m-guest");
    expect(byId.get("m-guest")!.reasons).toContainEqual({ signal: "mention", points: 0.3, text: 'was the guest on "Backing deep tech"' });
    expect(signals("m-guest")).toEqual(["contact", "keyword", "mention", "semantic"]);
    expect(signals("m-topic")).toEqual(["contact", "topics"]);
    expect(byId.get("m-topic")!.reasons).toContainEqual({ signal: "topics", points: 0.25, text: "cares about Fundraising" });
    expect(byId.get("m-topic")!.reasons).toContainEqual({ signal: "contact", points: 0.1, text: "not contacted in 60 days" });
    expect(signals("m-lp")).toEqual(["contact", "reach", "relationship", "segment"]);
    expect(byId.get("m-lp")!.reasons.map((r) => r.text)).toEqual(
      expect.arrayContaining([
        "in the lp segment this content is for",
        "relationship: LP",
        "runs The Fake Letter (newsletter, 4,000 people)",
        "contacted 5 days ago, too soon to ask again",
      ]),
    );
    expect(signals("m-org")).toEqual(["contact", "keyword"]);

    for (const a of amplifiers) expect(a.score).toBeCloseTo(a.reasons.reduce((sum, r) => sum + r.points, 0));
  });

  it("drops anyone who opted out or shares no language with the content", async () => {
    const { db, services } = await setup();
    const { amplifiers } = await searchAudience(db, services, { asset_id: "w-ep-youtube" });
    const ids = amplifiers.map((a) => a.id);

    expect(ids).not.toContain("m-optout");
    expect(ids).not.toContain("m-fr");
  });

  it("searches from a query through member cards and profile text", async () => {
    const { db, services } = await setup();
    const { amplifiers } = await searchAudience(db, services, { query: "Zorblax investors" });

    expect(amplifiers.map((a) => a.id).sort()).toEqual(["m-guest", "m-org"]);
    expect(services.embedCalls).toEqual([{ texts: ["Zorblax investors"], inputType: "query" }]);
    expect(services.vectors.queries[0]!.options).toEqual({ topK: 50, namespace: db.tenantId, filter: { type: "member" } });
  });

  it("finds members by topic ids alone", async () => {
    const { db, services } = await setup();
    const { amplifiers } = await searchAudience(db, services, { topic_ids: ["fundraising"] });

    expect(amplifiers.map((a) => a.id)).toEqual(["m-topic"]);
    expect(services.embedCalls).toEqual([]);
  });

  it("never returns another tenant's members", async () => {
    const mine = await seedTenant();
    const theirs = await seedTenant("Other Fund");
    const services = fakeServices();
    await seedMember(theirs.db, services.vectors, {
      id: "m-theirs",
      name: "Gus Elsewhere",
      segment: "lp",
      organisation: "Zorblax Robotics",
      topics: [["fundraising", 1]],
      card: "raising money",
    });
    services.vectors.upsert([{ id: await memberVectorId(theirs.tenantId, "m-theirs"), namespace: mine.tenantId, values: [1, 0, 0, 0], metadata: { type: "member" } }]);

    const { amplifiers } = await searchAudience(mine.db, services, { query: "Zorblax raising money", topic_ids: ["fundraising"] });
    expect(amplifiers).toEqual([]);
  });

  it("answers 404 for an asset the tenant doesn't have", async () => {
    const { db, services } = await setup();
    await expect(searchAudience(db, services, { asset_id: "nope" })).rejects.toEqual(new SearchError(404, "No asset nope"));
  });
});

describe("contactGap", () => {
  const today = new Date("2026-12-18T09:00:00Z");

  it("favours people not contacted lately and holds back on recent or cold contacts", () => {
    expect(contactGap(null, today).points).toBe(0.05);
    expect(contactGap(daysAgo(3), today).points).toBe(-0.1);
    expect(contactGap(daysAgo(30), today).points).toBe(0.03);
    expect(contactGap(daysAgo(90), today).points).toBe(0.1);
    expect(contactGap(daysAgo(400), today)).toEqual({ points: 0.02, text: "last contacted 400 days ago, may have gone cold" });
  });
});

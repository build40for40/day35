import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ensureTenant, forTenant } from "../db/index.ts";
import { createKey } from "../keys/keys.ts";
import { call } from "../test/store-fixtures.ts";
import { seedTenant } from "../test/seed.ts";
import { addAmplifiers, addContent, QUESTIONS, readOnboarding, setVocabulary } from "./index.ts";

async function newSpace() {
  const tenantId = `org_test_${crypto.randomUUID().replaceAll("-", "")}`;
  await ensureTenant(env.DB, tenantId, "New Fund");
  const db = forTenant(env.DB, tenantId);
  const { key } = await createKey(db, "test");
  return { db, key };
}

describe("onboarding routes", () => {
  it("lists the questions, saves answers and clears blank ones", async () => {
    const { key } = await newSpace();
    const empty = (await (await call(key, "GET", "/onboarding")).json()) as Awaited<ReturnType<typeof readOnboarding>>;
    expect(empty.questions.map((q) => q.answer)).toEqual(QUESTIONS.map(() => null));
    expect(empty.next[0]).toMatch(/^Ask the creator/);

    expect(await (await call(key, "PUT", "/onboarding/answers/about", { answer: "  A fund with four podcasts. " })).json()).toEqual({
      id: "about",
      answer: "A fund with four podcasts.",
    });
    const saved = (await (await call(key, "GET", "/onboarding")).json()) as Awaited<ReturnType<typeof readOnboarding>>;
    expect(saved.questions[0]!.answer).toBe("A fund with four podcasts.");
    expect(saved.setup.answers).toBe(1);

    await call(key, "PUT", "/onboarding/answers/about", { answer: " " });
    expect((await (await call(key, "GET", "/me")).json()) as { setup: { answers: number } }).toMatchObject({ setup: { answers: 0 } });
  });

  it("refuses unknown questions, bad bodies and callers with no credentials", async () => {
    const { key } = await newSpace();
    expect((await call(key, "PUT", "/onboarding/answers/nope", { answer: "hi" })).status).toBe(404);
    expect((await call(key, "PUT", "/onboarding/answers/about", { text: "hi" })).status).toBe(400);
    expect((await call(null, "GET", "/onboarding")).status).toBe(401);
  });
});

describe("onboarding", () => {
  it("sets the vocabulary from light lists, slugging ids and keeping none", async () => {
    const { db } = await newSpace();
    const vocabulary = await setVocabulary(db, {
      shows: [{ label: "Fault Line", language: "en" }],
      topics: [
        { label: "Deep tech", belongs: "Science-based startups." },
        { id: "quantum", label: "Quantum", belongs: "Quantum computing.", parent_id: "deep_tech" },
      ],
      relationships: [{ label: "Portfolio founder" }],
    });
    expect(vocabulary.shows).toEqual([{ id: "fault_line", label: "Fault Line", language: "en" }]);
    expect(vocabulary.topics.map((t) => [t.id, t.parent_id])).toEqual([
      ["deep_tech", null],
      ["quantum", "deep_tech"],
    ]);
    expect(vocabulary.relationships.map((r) => r.id)).toEqual(["none", "portfolio_founder"]);
    await expect(setVocabulary(db, { topics: [{ label: "Orphan", belongs: "x", parent_id: "missing" }] })).rejects.toThrow(/not in the list/);
  });

  it("adds content with the platform, kind and language worked out, and names what bounced", async () => {
    const { db } = await seedTenant();
    const report = await addContent(db, env.INGEST, [
      { title: "Raising in 2026", url: "https://www.youtube.com/watch?v=abc", published_at: "2026-03-01", show: "le_test", topics: [{ id: "fundraising", confidence: 0.9 }] },
      { title: "Untagged", url: "https://example.substack.com/p/untagged", published_at: "2026-03-02T08:00:00Z" },
      { id: "bad", title: "Crypto", url: "https://example.com/crypto", published_at: "2026-03-03", topics: [{ id: "crypto", confidence: 1 }] },
    ]);
    expect(report).toMatchObject({ added: 2, rejected: [{ id: "bad", issues: [expect.stringMatching(/crypto/)] }], needs_review: ["newsletter:https://example.substack.com/p/untagged"] });
    expect(await db.first("SELECT platform, kind, language FROM assets WHERE tenant_id = ?1 AND id = 'youtube:https://www.youtube.com/watch?v=abc'")).toEqual({
      platform: "youtube",
      kind: "episode",
      language: "fr",
    });
  });

  it("adds amplifiers, opting out the ones who asked", async () => {
    const { db } = await seedTenant();
    const report = await addAmplifiers(db, env.INGEST, [
      { name: "Pat Example", segment: "lp", relationships: ["lp"], channels: [{ type: "newsletter", name: "Pat's Picks" }] },
      { name: "Olive Out", opted_out: true },
    ]);
    expect(report).toMatchObject({ added: 2, rejected: [] });
    const rows = await db.all("SELECT id, segment, consent, relationship_to_tenant FROM audience_members WHERE tenant_id = ?1 ORDER BY id");
    expect(rows).toEqual([
      { id: "olive_out", segment: "enthusiast", consent: "opted_out", relationship_to_tenant: '["none"]' },
      { id: "pat_example", segment: "lp", consent: "unknown", relationship_to_tenant: '["lp"]' },
    ]);
  });
});

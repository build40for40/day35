import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { keyedTenant } from "../test/store-fixtures.ts";
import { D1PlayStore } from "./d1-store.ts";
import { demoRun, remixRun } from "./test-fixtures.ts";
import { newRun, type NewRun, type Play } from "./schema.ts";

const NOW = new Date("2026-12-18T06:00:00Z");
const TODAY = "2026-12-18";
const store = () => new D1PlayStore(env.DB);
const run = (date = TODAY): NewRun => newRun.parse({ ...demoRun(date), run_date: date });

describe("the D1 plays store", () => {
  it("saves a run with ranks, asset copies and follow-ups resolved to ids", async () => {
    const { tenantId } = await keyedTenant();
    const saved = await store().saveRun(tenantId, run(), NOW);
    expect(saved.map((p) => p.rank)).toEqual([1, 2, 3]);

    const [first] = await store().listPlays(tenantId, { runDate: TODAY });
    expect(first).toMatchObject({ id: saved[0]!.id, run_date: TODAY, status: "open", asset: saved[0]!.asset, trigger: saved[0]!.trigger });

    const reconnect = saved.find((p) => p.actions.some((a) => a.follows))!;
    const followUp = reconnect.actions.find((a) => a.follows)!;
    expect(reconnect.actions.map((a) => a.id)).toContain(followUp.follows);
    expect(await store().getPlay(tenantId, reconnect.id)).toEqual(reconnect);
  });

  it("finds plays by asset", async () => {
    const { tenantId } = await keyedTenant();
    const [play] = await store().saveRun(tenantId, run(), NOW);
    const found = await store().listPlays(tenantId, { assetId: play!.asset!.id });
    expect(found.map((p) => p.id)).toContain(play!.id);
  });

  it("replaces untouched plays on a rerun and keeps the ones you acted on, ranked first", async () => {
    const { tenantId } = await keyedTenant();
    const [kept, dropped] = await store().saveRun(tenantId, run(), NOW);
    await store().updateAction(tenantId, kept!.id, kept!.actions[0]!.id, { status: "done", outcome: null }, NOW);

    const again = await store().saveRun(tenantId, run(), NOW);
    const today = await store().listPlays(tenantId, { runDate: TODAY });
    expect(today.map((p) => p.id)).toEqual([kept!.id, ...again.map((p) => p.id)]);
    expect(today.map((p) => p.rank)).toEqual([1, 2, 3, 4]);
    expect(await store().getPlay(tenantId, dropped!.id)).toBeNull();
  });

  it("marks a play done when a send is ticked, open when it's unticked, and keeps a skip", async () => {
    const { tenantId } = await keyedTenant();
    const [play] = await store().saveRun(tenantId, run(), NOW);
    const action = play!.actions[0]!;

    const done = await store().updateAction(tenantId, play!.id, action.id, { status: "done", outcome: "replied" }, NOW);
    expect(done).toMatchObject({ status: "done" });
    expect(done!.actions[0]).toMatchObject({ status: "done", outcome: "replied" });

    const undone = await store().updateAction(tenantId, play!.id, action.id, { status: "open", outcome: "replied" }, NOW);
    expect(undone).toMatchObject({ status: "open" });
    expect(undone!.actions[0]).toMatchObject({ status: "open", outcome: null });

    await store().updatePlay(tenantId, play!.id, { status: "skipped", reason: "wrong_tone", note: "Too chirpy" }, NOW);
    const stillSkipped = await store().updateAction(tenantId, play!.id, action.id, { status: "done", outcome: null }, NOW);
    expect(stillSkipped).toMatchObject({ status: "skipped", skip_reason: "wrong_tone", skip_note: "Too chirpy" });

    const reopened = await store().updatePlay(tenantId, play!.id, { status: "open" }, NOW);
    expect(reopened).toMatchObject({ status: "open", skip_reason: null, skip_note: null });
  });

  it("answers null for an unknown play or action", async () => {
    const { tenantId } = await keyedTenant();
    const [play] = await store().saveRun(tenantId, run(), NOW);
    expect(await store().getPlay(tenantId, "nope")).toBeNull();
    expect(await store().updatePlay(tenantId, "nope", { status: "done" }, NOW)).toBeNull();
    expect(await store().updateAction(tenantId, play!.id, "nope", { status: "done", outcome: null }, NOW)).toBeNull();
  });

  it("keeps each tenant to its own plays", async () => {
    const a = await keyedTenant();
    const b = await keyedTenant();
    const [play] = await store().saveRun(a.tenantId, run(), NOW);
    expect(await store().listPlays(b.tenantId, { runDate: TODAY })).toEqual([]);
    expect(await store().getPlay(b.tenantId, play!.id)).toBeNull();
    expect(await store().updatePlay(b.tenantId, play!.id, { status: "done" }, NOW)).toBeNull();
  });

  it("lists occasions inside the window, soonest first", async () => {
    const { tenantId, db } = await keyedTenant();
    await db.run(
      `INSERT INTO occasions (tenant_id, id, name, next_date, lead_days, topics, asset_ids) VALUES
        (?1, 'slush', 'Slush', '2027-01-01', 30, '["deeptech"]', '["a1"]'),
        (?1, 'demo-day', 'Demo Day', '2026-12-24', 7, '[]', '[]'),
        (?1, 'birthday', 'Fund birthday', '2027-03-18', 14, '[]', '[]'),
        (?1, 'past', 'Last week', '2026-12-11', 14, '[]', '[]')`,
    );
    const occasions = await store().listOccasions(tenantId, { from: TODAY, withinDays: 14 });
    expect(occasions.map((o) => o.name)).toEqual(["Demo Day", "Slush"]);
    expect(occasions[1]).toMatchObject({ topics: ["deeptech"], asset_ids: ["a1"], audience_member_ids: [] });
  });
});

describe("the plays routes for a real tenant", () => {
  const call = (key: string | null, path: string, init: RequestInit = {}) =>
    exports.default.fetch(`https://build40for40.com/day35/api${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    });

  it("saves to D1 with an API key, and callers without one never see it", async () => {
    const tenant = await keyedTenant();
    const saved = await call(tenant.key, "/plays", { method: "POST", body: JSON.stringify(run("2026-01-02")) });
    expect(saved.status).toBe(201);
    const { plays } = (await saved.json()) as { plays: Play[] };
    expect(plays.every((p) => p.tenant_id === tenant.tenantId)).toBe(true);

    const mine = (await (await call(tenant.key, "/plays?date=2026-01-02")).json()) as { plays: Play[] };
    expect(mine.plays.map((p) => p.id)).toEqual(plays.map((p) => p.id));
    const shared = (await (await call(null, "/plays?date=2026-01-02")).json()) as { plays: Play[] };
    expect(shared.plays).toEqual([]);

    const ticked = await call(tenant.key, `/plays/${plays[0]!.id}/actions/${plays[0]!.actions[0]!.id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "done" }),
    });
    expect(((await ticked.json()) as Play).status).toBe("done");
    expect((await call(null, `/plays/${plays[0]!.id}`)).status).toBe(404);
  });

  it("refuses a bad key instead of falling back to the shared store", async () => {
    expect((await call("not-a-key", "/plays")).status).toBe(401);
  });
});

describe("the D1 plays store, learning from the host", () => {
  it("keeps a remix's cover, sources and mentions, and finds it by any source", async () => {
    const { tenantId } = await keyedTenant();
    const [play] = await store().saveRun(tenantId, newRun.parse(remixRun(TODAY)), NOW);
    const got = await store().getPlay(tenantId, play!.id);
    expect(got!.cover).toMatchObject({ format: "carousel", slides: ["Northwind: chips", "Brightkite: drones", "Quayside: ports"] });
    expect(got!.made_from.map((a) => a.id)).toEqual(["seed-a", "seed-b", "seed-c"]);
    expect(got!.actions[0]!.mentions).toEqual(["Northwind", "Brightkite", "Quayside"]);
    expect((await store().listPlays(tenantId, { assetId: "seed-c" })).map((p) => p.id)).toEqual([play!.id]);
  });

  it("saves the post's link and keeps it when a later update leaves it out", async () => {
    const { tenantId } = await keyedTenant();
    const [play] = await store().saveRun(tenantId, newRun.parse(remixRun(TODAY)), NOW);
    const post = play!.actions[0]!.id;
    const link = "https://www.linkedin.com/feed/update/urn:li:activity:1";
    await store().updateAction(tenantId, play!.id, post, { status: "done", outcome: null, link }, NOW);
    const kept = await store().updateAction(tenantId, play!.id, post, { status: "done", outcome: null }, NOW);
    expect(kept!.actions[0]).toMatchObject({ status: "done", link });
  });

  it("remembers notes per tenant, newest first, and forgets them", async () => {
    const { tenantId } = await keyedTenant();
    const other = await keyedTenant();
    await store().addNote(tenantId, { body: "No French to the LPs", play_id: null }, new Date("2026-12-17T07:00:00Z"));
    const newer = await store().addNote(tenantId, { body: "Ask founders only once it's posted", play_id: "p1" }, NOW);
    expect((await store().listNotes(tenantId)).map((n) => n.body)).toEqual(["Ask founders only once it's posted", "No French to the LPs"]);
    expect(await store().listNotes(other.tenantId)).toEqual([]);
    expect(await store().deleteNote(other.tenantId, newer.id)).toBe(false);
    expect(await store().deleteNote(tenantId, newer.id)).toBe(true);
    expect(await store().listNotes(tenantId)).toHaveLength(1);
  });

  it("serves notes and save checks over the API", async () => {
    const { key } = await keyedTenant();
    const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
    const base = "https://build40for40.com/day35/api/plays";
    const bad = remixRun(TODAY);
    bad.plays[0]!.headline = "Post your three 2026 bets as one carousel";
    const saved = await exports.default.fetch(base, { method: "POST", headers, body: JSON.stringify(bad) });
    expect(saved.status).toBe(201);
    expect(((await saved.json()) as { checks: { rule: string }[] }).checks.map((c) => c.rule)).toEqual(["count_not_names"]);

    const added = await exports.default.fetch(`${base}/notes`, { method: "POST", headers, body: JSON.stringify({ body: "Name the companies" }) });
    expect(added.status).toBe(201);
    const { id } = (await added.json()) as { id: string };
    const listed = (await (await exports.default.fetch(`${base}/notes`, { headers })).json()) as { notes: { body: string }[] };
    expect(listed.notes.map((n) => n.body)).toEqual(["Name the companies"]);
    expect((await exports.default.fetch(`${base}/notes/${id}`, { method: "DELETE", headers })).status).toBe(200);
  });
});

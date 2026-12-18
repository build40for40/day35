import { exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { demoOccasions, demoRun } from "./test-fixtures.ts";
import { notification, playPageOrigin } from "./routes.ts";
import { newRun, type Play } from "./schema.ts";
import { MemoryPlayStore } from "./store.ts";
import { addDays, londonDate } from "./time.ts";

const BASE = "https://build40for40.com/day35/api";
const NOW = new Date("2026-12-18T06:00:00Z");
const TODAY = "2026-12-18";

const call = (path: string, init?: RequestInit) => exports.default.fetch(`${BASE}${path}`, init);
const patch = (path: string, body: unknown) =>
  call(path, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("the plays schema", () => {
  it("accepts the demo run", () => {
    expect(newRun.safeParse(demoRun(TODAY)).success).toBe(true);
  });

  it("rejects more than 3 plays, because nobody reads a fourth", () => {
    const run = demoRun(TODAY);
    run.plays.push(run.plays[0]!);
    expect(newRun.safeParse(run).success).toBe(false);
  });

  it("only lets a caught_up play go without an asset", () => {
    const run = demoRun(TODAY);
    run.plays = [{ ...run.plays[0]!, asset: null }];
    expect(newRun.safeParse(run).success).toBe(false);
    run.plays[0]!.rung = "caught_up";
    expect(newRun.safeParse(run).success).toBe(true);
  });

  it("only lets an action follow an earlier one", () => {
    const run = demoRun(TODAY);
    run.plays[2]!.actions[0]!.follows = 1;
    expect(newRun.safeParse(run).success).toBe(false);
  });
});

describe("the memory store", () => {
  it("resolves follow-ups to action ids and ranks the run", async () => {
    const store = new MemoryPlayStore();
    const saved = await store.saveRun("t", demoRun(TODAY), NOW);
    expect(saved.map((p) => p.rank)).toEqual([1, 2, 3]);
    const slush = saved[2]!;
    expect(slush.actions[1]!.follows).toBe(slush.actions[0]!.id);
  });

  it("replaces untouched plays when a day is rerun, and keeps the ones Arnaud acted on", async () => {
    const store = new MemoryPlayStore();
    const first = await store.saveRun("t", demoRun(TODAY), NOW);
    await store.updateAction("t", first[0]!.id, first[0]!.actions[0]!.id, { status: "done", outcome: null }, NOW);
    const second = await store.saveRun("t", { run_date: TODAY, plays: demoRun(TODAY).plays.slice(0, 1) }, NOW);
    const all = await store.listPlays("t", { runDate: TODAY });
    expect(all.map((p) => p.id)).toEqual([first[0]!.id, second[0]!.id]);
    expect(second[0]!.rank).toBe(2);
  });

  it("marks a play done when any action is sent, and open again when undone", async () => {
    const store = new MemoryPlayStore();
    const [play] = await store.saveRun("t", demoRun(TODAY), NOW);
    const action = play!.actions[1]!;
    let updated = await store.updateAction("t", play!.id, action.id, { status: "done", outcome: "replied" }, NOW);
    expect(updated?.status).toBe("done");
    expect(updated?.actions[1]?.outcome).toBe("replied");
    updated = await store.updateAction("t", play!.id, action.id, { status: "open", outcome: "replied" }, NOW);
    expect(updated?.status).toBe("open");
    expect(updated?.actions[1]?.outcome).toBeNull();
  });

  it("keeps tenants apart", async () => {
    const store = new MemoryPlayStore();
    const [play] = await store.saveRun("a", demoRun(TODAY), NOW);
    expect(await store.getPlay("b", play!.id)).toBeNull();
    expect(await store.listPlays("b", {})).toEqual([]);
    expect(await store.updatePlay("b", play!.id, { status: "done" }, NOW)).toBeNull();
  });

  it("finds an asset's past plays, for the cooldown check", async () => {
    const store = new MemoryPlayStore();
    await store.saveRun("t", demoRun(TODAY), NOW);
    const bench = await store.listPlays("t", { assetId: "demo:linkedin:bench" });
    expect(bench).toHaveLength(1);
  });

  it("lists occasions coming up within the window", async () => {
    const store = new MemoryPlayStore({ occasions: demoOccasions("t", TODAY) });
    const soon = await store.listOccasions("t", { from: TODAY, withinDays: 14 });
    expect(soon.map((m) => m.name)).toEqual(["Demo Day", "Slush"]);
  });
});

describe("the notification", () => {
  const origin = "https://build40for40.com";

  it("leads with the top play and counts the rest", async () => {
    const store = new MemoryPlayStore();
    const plays = await store.saveRun("t", demoRun(TODAY), NOW);
    const n = notification(plays, TODAY, origin);
    expect(n.title).toBe(plays[0]!.headline);
    expect(n.body).toMatch(/^Plus 2 more/);
    expect(n.url).toBe(`${origin}/day35/plays/?date=${TODAY}`);
  });

  it("says all caught up when there's nothing to do", () => {
    const caughtUp = [{ rung: "caught_up" } as Play];
    expect(notification(caughtUp, TODAY, origin).title).toMatch(/caught up/);
    expect(notification([], TODAY, origin).title).toMatch(/caught up/);
  });
});

describe("the plays routes", () => {
  const save = (run: unknown) =>
    call("/plays", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer test-token" }, body: JSON.stringify(run) });

  beforeAll(async () => {
    const yesterday = addDays(londonDate(), -1);
    await save({ run_date: yesterday, plays: demoRun(yesterday).plays.slice(0, 1) });
    await save({ plays: demoRun(londonDate()).plays });
  });

  it("starts with no plays on a day nobody ran", async () => {
    const body = (await (await call(`/plays?date=${addDays(londonDate(), -30)}`)).json()) as { plays: Play[] };
    expect(body.plays).toEqual([]);
  });

  it("lists today's plays with a notification", async () => {
    const response = await call("/plays");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { date: string; plays: Play[]; notification: { title: string } };
    expect(body.date).toBe(londonDate());
    expect(body.plays).toHaveLength(3);
    expect(body.notification.title).toBe(body.plays[0]!.headline);
  });

  it("lists yesterday's plays by date", async () => {
    const response = await call(`/plays?date=${addDays(londonDate(), -1)}`);
    const body = (await response.json()) as { plays: Play[] };
    expect(body.plays).toHaveLength(1);
  });

  it("gets, ticks off and skips a play", async () => {
    const { plays } = (await (await call("/plays")).json()) as { plays: Play[] };
    const play = plays[0]!;

    expect(((await (await call(`/plays/${play.id}`)).json()) as Play).headline).toBe(play.headline);

    const ticked = await patch(`/plays/${play.id}/actions/${play.actions[0]!.id}`, { status: "done" });
    expect(((await ticked.json()) as Play).status).toBe("done");

    const skipped = await patch(`/plays/${play.id}`, { status: "skipped", reason: "posted_recently" });
    expect(((await skipped.json()) as Play).skip_reason).toBe("posted_recently");
  });

  it("rejects a skip without a reason", async () => {
    const { plays } = (await (await call("/plays")).json()) as { plays: Play[] };
    expect((await patch(`/plays/${plays[0]!.id}`, { status: "skipped" })).status).toBe(400);
  });

  it("answers 404 for an unknown play or action", async () => {
    expect((await call("/plays/nope")).status).toBe(404);
    const { plays } = (await (await call("/plays")).json()) as { plays: Play[] };
    expect((await patch(`/plays/${plays[0]!.id}/actions/nope`, { status: "done" })).status).toBe(404);
  });

  it("saves a run only with the token", async () => {
    const init = (token?: string): RequestInit => ({
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ plays: demoRun(londonDate()).plays.slice(0, 1) }),
    });
    expect((await call("/plays", init())).status).toBe(401);
    expect((await call("/plays", init("wrong"))).status).toBe(401);
    const response = await call("/plays", init("test-token"));
    expect(response.status).toBe(201);
    const body = (await response.json()) as { plays: Play[]; notification: { url: string } };
    expect(body.plays).toHaveLength(1);
    expect(body.notification.url).toContain("/day35/plays/?date=");
  });

  it("rejects an invalid run", async () => {
    const response = await call("/plays", {
      method: "POST",
      headers: { Authorization: "Bearer test-token" },
      body: JSON.stringify({ plays: [] }),
    });
    expect(response.status).toBe(400);
  });

  it("lists no occasions until there's a way to add one", async () => {
    const body = (await (await call("/occasions?within_days=14")).json()) as { occasions: unknown[] };
    expect(body.occasions).toEqual([]);
  });

  it("allows the local landing page through CORS, and nobody else", async () => {
    const local = await call("/plays", { headers: { Origin: "http://localhost:8787" } });
    expect(local.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:8787");
    const other = await call("/plays", { headers: { Origin: "https://example.com" } });
    expect(other.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});

describe("the notification link", () => {
  it("always opens the Play page on the main site, even when saved through the MCP subdomain", () => {
    expect(notification([], TODAY, "https://day35.build40for40.com").url).toBe(`https://build40for40.com/day35/plays/?date=${TODAY}`);
    expect(playPageOrigin("https://build40for40.com")).toBe("https://build40for40.com");
    expect(playPageOrigin("http://localhost:8788")).toBe("http://localhost:8788");
  });
});

import { describe, expect, it } from "vitest";
import { checkRun } from "./checks.ts";
import { newRun } from "./schema.ts";
import { demoRun, remixRun } from "./test-fixtures.ts";

const TODAY = "2026-12-18";
const rules = (input: unknown) => checkRun(newRun.parse(input)).map((c) => `${c.rule}@${c.play}${c.action === undefined ? "" : `.${c.action}`}`);

describe("the plays checks", () => {
  it("pass a remix done right, and the demo run", () => {
    expect(rules(remixRun(TODAY))).toEqual([]);
    expect(rules(demoRun(TODAY))).toEqual([]);
  });

  it("catch counting instead of naming, in the headline or the cover", () => {
    const run = remixRun(TODAY);
    run.plays[0]!.headline = "Year in review season. Post your three 2026 bets as one carousel.";
    run.plays[0]!.cover.title = "Our 3 bets";
    expect(rules(run)).toEqual(["count_not_names@0", "count_not_names@0"]);
  });

  it("don't mistake a year for a count", () => {
    const run = remixRun(TODAY);
    run.plays[0]!.cover.title = "Europe is building the hard stuff. Our 2026 bets.";
    expect(rules(run)).toEqual([]);
  });

  it("catch asking for a reshare before the post is live", () => {
    const run = remixRun(TODAY);
    const ask = run.plays[0]!.actions[1]!;
    ask.draft = "Doing a 2026 look back tomorrow, would mean a lot if you dropped a comment.";
    delete (ask as { follows?: number }).follows;
    expect(rules(run)).toEqual(["ask_before_post@0.1"]);
  });

  it("catch a reshare ask with no link, in French too", () => {
    const run = remixRun(TODAY);
    run.plays[0]!.actions[1]!.draft = "Petit récap de nos paris 2026 sur LinkedIn. Un like ou un commentaire nous aide beaucoup !";
    expect(rules(run)).toEqual(["ask_without_link@0.1"]);
  });

  it("suggest tagging a remix's companies, listing its sources, and a shorter why_now", () => {
    const run = remixRun(TODAY);
    const play = run.plays[0]! as Record<string, unknown> & (typeof run.plays)[0];
    play.actions[0]!.mentions = [];
    play.made_from = [];
    play.why_now = "x".repeat(300);
    const checks = checkRun(newRun.parse(run));
    expect(checks.map((c) => c.rule).sort()).toEqual(["cover_without_sources", "long_why_now", "untagged_remix"]);
    expect(checks.every((c) => c.level === "consider")).toBe(true);
  });

  it("refuse a {link} with nothing to follow", () => {
    const run = remixRun(TODAY);
    delete (run.plays[0]!.actions[1] as { follows?: number }).follows;
    expect(newRun.safeParse(run).success).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { clipOrder, decideMatch, judgeMatch, matchCandidates, type MatchAsset } from "./match.ts";
import { fakeFetch, json } from "./test/fake-fetch.ts";
import { createTypeSafe } from "./typesafe.ts";

function asset(overrides: Partial<MatchAsset> & { id: string }): MatchAsset {
  return {
    kind: "episode",
    platform: "youtube",
    title: "Episode 12: a made up founder story",
    published_at: "2026-11-02T07:00:00Z",
    show: "test_show",
    episode_number: 12,
    guest: "Alex Example",
    text: null,
    ...overrides,
  };
}

describe("matchCandidates", () => {
  const base = asset({ id: "yt-12" });

  it("keeps same family assets published within 14 days", () => {
    const others = [
      asset({ id: "sp-12", platform: "spotify", published_at: "2026-11-15T07:00:00Z", show: null, episode_number: null }),
      asset({ id: "short-12", kind: "short", published_at: "2026-10-20T07:00:00Z", show: null, episode_number: null }),
      asset({ id: "late", published_at: "2026-11-17T07:00:00Z", show: "le_test" }),
    ];
    expect(matchCandidates(base, others).map((a) => a.id)).toEqual(["sp-12", "short-12"]);
  });

  it("keeps assets outside the window that share show and episode number", () => {
    const others = [
      asset({ id: "reupload", published_at: "2027-03-01T07:00:00Z" }),
      asset({ id: "other-episode", published_at: "2027-03-01T07:00:00Z", episode_number: 13 }),
    ];
    expect(matchCandidates(base, others).map((a) => a.id)).toEqual(["reupload"]);
  });

  it("never matches across kind families or with itself", () => {
    const others = [base, asset({ id: "post-12", kind: "post", platform: "linkedin" }), asset({ id: "pdf", kind: "pdf" })];
    expect(matchCandidates(base, others)).toEqual([]);
  });

  it("does not pair on a missing episode number", () => {
    const noNumber = asset({ id: "a", episode_number: null });
    const later = asset({ id: "b", episode_number: null, published_at: "2027-01-01T00:00:00Z" });
    expect(matchCandidates(noNumber, [later])).toEqual([]);
  });
});

describe("judgeMatch", () => {
  it("asks the three questions in one request with both records as state", async () => {
    const { fetch, calls } = fakeFetch([
      json({
        model: "jev-1.14",
        answers: {
          same_content: { type: "noul", noul: 0.93 },
          same_guest: { type: "noul", noul: 0.97 },
          clip_of: { type: "noul", noul: 0.04 },
        },
        usage: { input_tokens: 900, output_tokens: 3 },
      }),
    ]);
    const first = asset({ id: "yt-12", text: "x".repeat(1500) });
    const second = asset({ id: "sp-12", platform: "spotify", published_at: "2026-11-03T06:00:00Z", text: "Bonjour" });

    const scores = await judgeMatch(createTypeSafe({ apiKey: "k", fetch }), first, second);

    expect(scores).toEqual({ same_content: 0.93, same_guest: 0.97, clip_of: 0.04 });
    expect(calls).toHaveLength(1);
    const body = calls[0]!.body as { state: { first: { text: string }; second: unknown }; questions: object };
    expect(Object.keys(body.questions)).toEqual(["same_content", "same_guest", "clip_of"]);
    expect(body.state.first.text).toHaveLength(1000);
    expect(body.state.second).toEqual({
      title: "Episode 12: a made up founder story",
      platform: "spotify",
      published_at: "2026-11-03",
      guest: "Alex Example",
      text: "Bonjour",
    });
  });
});

describe("decideMatch", () => {
  it("links same_content of 0.7 or more with clip_of below 0.7", () => {
    expect(decideMatch({ same_content: 0.7, same_guest: 0.9, clip_of: 0.69 })).toEqual({ decision: "linked", clip: false });
  });

  it("keeps a clip separate, whatever same_content says, and marks it for a parent work", () => {
    expect(decideMatch({ same_content: 0.95, same_guest: 0.9, clip_of: 0.7 })).toEqual({ decision: "separate", clip: true });
    expect(decideMatch({ same_content: 0.1, same_guest: 0.1, clip_of: 0.8 })).toEqual({ decision: "separate", clip: true });
  });

  it("sends same_content from 0.3 to 0.7 to review", () => {
    expect(decideMatch({ same_content: 0.3, same_guest: 0.5, clip_of: 0.2 })).toEqual({ decision: "review", clip: false });
    expect(decideMatch({ same_content: 0.69, same_guest: 0.9, clip_of: 0.2 })).toEqual({ decision: "review", clip: false });
  });

  it("keeps same_content below 0.3 separate", () => {
    expect(decideMatch({ same_content: 0.29, same_guest: 0.95, clip_of: 0.2 })).toEqual({ decision: "separate", clip: false });
  });

  it("sends a high same_content with a low same_guest to review", () => {
    expect(decideMatch({ same_content: 0.9, same_guest: 0.29, clip_of: 0.1 })).toEqual({ decision: "review", clip: false });
  });

  it("breaks a review band tie as separate when the guests differ", () => {
    expect(decideMatch({ same_content: 0.5, same_guest: 0.1, clip_of: 0.1 })).toEqual({ decision: "separate", clip: false });
  });
});

describe("clipOrder", () => {
  it("makes the short or highlight the clip of the episode", () => {
    const episode = asset({ id: "ep" });
    const short = asset({ id: "short", kind: "short" });
    expect(clipOrder(short, episode)).toEqual({ parent: episode, clip: short });
    expect(clipOrder(episode, short)).toEqual({ parent: episode, clip: short });
  });

  it("falls back to the shorter text when both are the same kind", () => {
    const long = asset({ id: "long", text: "a long transcript ".repeat(20) });
    const brief = asset({ id: "brief", text: "a cut" });
    expect(clipOrder(long, brief)).toEqual({ parent: long, clip: brief });
  });
});

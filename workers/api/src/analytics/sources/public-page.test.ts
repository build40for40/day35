import { describe, expect, it } from "vitest";
import { asset, context, FAKE_PLAIN_PAGE, FAKE_POST_PAGE, FAKE_YOUTUBE_NO_NUMBERS, FAKE_YOUTUBE_PAGE, OPEN_ROBOTS } from "../test-fixtures.ts";
import { publicPage } from "./public-page.ts";

const YT = "https://www.youtube.com/watch?v=fakeVid0001";
const YT_ROBOTS = "https://www.youtube.com/robots.txt";

describe("public-page source", () => {
  it("reads a public YouTube page with one page request and one robots request", async () => {
    const { ctx, calls } = context({ [YT_ROBOTS]: OPEN_ROBOTS, [YT]: FAKE_YOUTUBE_PAGE });
    expect(await publicPage.fetch(asset(), ctx)).toEqual({ ok: true, captured_at: "2026-12-18T10:00:30.000Z", metrics: { views: 48213, likes: 913 } });
    expect(calls).toEqual([YT_ROBOTS, YT]);
  });

  it("asks robots.txt once per host across assets", async () => {
    const { ctx, calls } = context({ [YT_ROBOTS]: OPEN_ROBOTS, [YT]: FAKE_YOUTUBE_PAGE, "https://www.youtube.com/watch?v=two": FAKE_YOUTUBE_PAGE });
    await publicPage.fetch(asset(), ctx);
    await publicPage.fetch(asset({ url: "https://www.youtube.com/watch?v=two" }), ctx);
    expect(calls.filter((c) => c.endsWith("robots.txt"))).toHaveLength(1);
  });

  it("reads schema.org counts from a LinkedIn post or a website", async () => {
    const li = "https://www.linkedin.com/posts/fake-post-1";
    const { ctx } = context({ "https://www.linkedin.com/robots.txt": OPEN_ROBOTS, [li]: FAKE_POST_PAGE });
    const result = await publicPage.fetch(asset({ platform: "linkedin", kind: "post", url: li }), ctx);
    expect(result).toMatchObject({ ok: true, metrics: { likes: 41, comments: 7 } });
  });

  it("never requests platforms that show no public numbers", async () => {
    const { ctx, calls } = context({});
    for (const platform of ["spotify", "apple_podcasts", "instagram", "tiktok", "x", "other"] as const) {
      expect(await publicPage.fetch(asset({ platform, url: "https://example.com/x" }), ctx)).toMatchObject({ ok: false, reason: "no_public_numbers" });
    }
    expect(calls).toEqual([]);
  });

  it("leaves a page alone when robots.txt forbids it or can't be read", async () => {
    const closed = context({ [YT_ROBOTS]: "User-agent: *\nDisallow: /", [YT]: FAKE_YOUTUBE_PAGE });
    expect(await publicPage.fetch(asset(), closed.ctx)).toMatchObject({ ok: false, reason: "blocked_by_robots" });
    expect(closed.calls).toEqual([YT_ROBOTS]);

    const down = context({ [YT_ROBOTS]: { status: 500 }, [YT]: FAKE_YOUTUBE_PAGE });
    expect(await publicPage.fetch(asset(), down.ctx)).toMatchObject({ ok: false, reason: "fetch_failed" });
    expect(down.calls).toEqual([YT_ROBOTS]);
  });

  it.each([
    [404, "not_found"],
    [410, "not_found"],
    [403, "blocked_by_platform"],
    [429, "rate_limited"],
    [502, "fetch_failed"],
  ] as const)("answers HTTP %i with %s, with no retry", async (status, reason) => {
    const { ctx, calls } = context({ [YT_ROBOTS]: OPEN_ROBOTS, [YT]: { status } });
    expect(await publicPage.fetch(asset(), ctx)).toMatchObject({ ok: false, reason });
    expect(calls).toHaveLength(2);
  });

  it("stops at a sign-in wall, a non-page or a network failure", async () => {
    const wall = context({ [YT_ROBOTS]: OPEN_ROBOTS, [YT]: { body: "x", finalUrl: "https://www.youtube.com/login?next=x" } });
    expect(await publicPage.fetch(asset(), wall.ctx)).toMatchObject({ ok: false, reason: "blocked_by_platform" });
    const pdf = context({ [YT_ROBOTS]: OPEN_ROBOTS, [YT]: { body: "%PDF", contentType: "application/pdf" } });
    expect(await publicPage.fetch(asset(), pdf.ctx)).toMatchObject({ ok: false, reason: "parse_failed" });
    const down = context({ [YT_ROBOTS]: OPEN_ROBOTS, [YT]: { throws: true } });
    expect(await publicPage.fetch(asset(), down.ctx)).toMatchObject({ ok: false, reason: "fetch_failed" });
  });

  it("says parse_failed or nothing_visible rather than guessing", async () => {
    const yt = context({ [YT_ROBOTS]: OPEN_ROBOTS, [YT]: FAKE_YOUTUBE_NO_NUMBERS });
    expect(await publicPage.fetch(asset(), yt.ctx)).toMatchObject({ ok: false, reason: "parse_failed" });
    const site = "https://example.com/episode";
    const plain = context({ "https://example.com/robots.txt": OPEN_ROBOTS, [site]: FAKE_PLAIN_PAGE });
    expect(await publicPage.fetch(asset({ platform: "website", url: site }), plain.ctx)).toMatchObject({ ok: false, reason: "nothing_visible" });
  });

  it("refuses links that aren't plain https or aren't on the platform", async () => {
    const { ctx, calls } = context({});
    for (const url of ["http://www.youtube.com/watch?v=x", "https://evil.example/watch?v=x", "https://" + "fake" + ":" + "x" + "\u0040www.youtube.com/watch?v=x", "https://www.youtube.com:8443/x", "not a url"]) {
      expect(await publicPage.fetch(asset({ url }), ctx)).toMatchObject({ ok: false, reason: "not_found" });
    }
    expect(calls).toEqual([]);
  });
});

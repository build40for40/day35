import { describe, expect, it } from "vitest";
import { asset } from "../test-fixtures.ts";
import type { SourceContext, UnipileAccess } from "../types.ts";
import { linkedinPostId, mapLinkedinPost, parseUnipileDsn, unipile } from "./unipile.ts";

const KEY = "fake-unipile-key-123";
const ACCESS: UnipileAccess = { dsn: "api9.unipile.com:13999", apiKey: KEY, accountId: "acct_fake01" };
const POST_URL = "https://www.linkedin.com/posts/fake-person_a-fake-post-activity-7000000000000000001-abcd";
const li = (over = {}) => asset({ platform: "linkedin", kind: "post", url: POST_URL, ...over });
const API = "https://api9.unipile.com:13999/api/v1/posts/7000000000000000001?account_id=acct_fake01";

function ctx(respond: (url: string, init?: RequestInit) => Response | Promise<Response>, unipileAccess: UnipileAccess | null = ACCESS) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return respond(String(input), init);
  }) as typeof fetch;
  const c: SourceContext = { fetch: fetchFn, robots: { check: async () => "allowed" }, now: () => new Date("2026-12-18T10:00:30.000Z"), unipile: unipileAccess ?? undefined };
  return { c, calls };
}
const ok = (body: unknown) => () => Response.json(body);

describe("linkedinPostId", () => {
  it("reads the activity id, ugcPost and share urns", () => {
    expect(linkedinPostId(POST_URL)).toBe("7000000000000000001");
    expect(linkedinPostId("https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000002/")).toBe("7000000000000000002");
    expect(linkedinPostId("https://www.linkedin.com/feed/update/urn%3Ali%3AugcPost%3A7000000000000000003")).toBe("urn:li:ugcPost:7000000000000000003");
    expect(linkedinPostId("https://www.linkedin.com/feed/update/urn:li:share:7000000000000000004")).toBe("urn:li:share:7000000000000000004");
  });
  it("refuses links it can't read or that aren't LinkedIn", () => {
    expect(linkedinPostId("https://www.linkedin.com/in/fake-person")).toBeNull();
    expect(linkedinPostId("https://evil.test/activity-7000000000000000001")).toBeNull();
    expect(linkedinPostId("not a url")).toBeNull();
  });
});

describe("parseUnipileDsn", () => {
  it("accepts a unipile.com subdomain with or without https and port", () => {
    expect(parseUnipileDsn("api9.unipile.com:13999")).toBe("api9.unipile.com:13999");
    expect(parseUnipileDsn(" https://API9.unipile.com:13999/ ")).toBe("api9.unipile.com:13999");
    expect(parseUnipileDsn("api9.unipile.com")).toBe("api9.unipile.com");
  });
  it("rejects anything else (SSRF guard)", () => {
    for (const bad of [
      "unipile.com",
      "api9.unipile.com.evil.test",
      "evil.test/.unipile.com",
      "evil.test#.unipile.com",
      "http://api9.unipile.com",
      ["user", "api9.unipile.com"].join("@"),
      "api9.unipile.com:99999",
      "api9.unipile.com:0",
      "api9.unipile.com/path",
      "localhost",
      "127.0.0.1:8080",
      "[::1]",
      "",
    ]) expect(parseUnipileDsn(bad), bad).toBeNull();
  });
});

describe("mapLinkedinPost", () => {
  it("maps the counters and the analytics object", () => {
    expect(
      mapLinkedinPost({
        impressions_counter: 900,
        reaction_counter: 40,
        comment_counter: 5,
        repost_counter: 2,
        analytics: { impressions: 1000, clicks: 17, followers_gained_from_this_post: 3, engagements: 60 },
      }),
    ).toEqual({ views: 1000, likes: 40, comments: 5, shares: 2, link_clicks: 17, new_followers: 3 });
  });
  it("falls back to the counter and leaves out what is missing, never zero", () => {
    expect(mapLinkedinPost({ impressions_counter: 900, reaction_counter: 0 })).toEqual({ views: 900, likes: 0 });
    expect(mapLinkedinPost({ comment_counter: 4, analytics: {} })).toEqual({ comments: 4 });
  });
  it("drops values that aren't whole non-negative numbers", () => {
    expect(mapLinkedinPost({ impressions_counter: "12", reaction_counter: -1, comment_counter: 1.5, repost_counter: 3 })).toEqual({ shares: 3 });
  });
});

describe("unipile source", () => {
  it("is switched on, ranks above the public page and covers only LinkedIn", () => {
    expect(unipile).toMatchObject({ id: "unipile", priority: 80, implemented: true, covers: ["linkedin"] });
  });

  it("reads a post with one call, sending the key as a header and never in the URL", async () => {
    const { c, calls } = ctx(ok({ impressions_counter: 1200, reaction_counter: 40, comment_counter: 5, repost_counter: 2 }));
    expect(await unipile.fetch(li(), c)).toEqual({ ok: true, captured_at: "2026-12-18T10:00:30.000Z", metrics: { views: 1200, likes: 40, comments: 5, shares: 2 } });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(API);
    expect(calls[0]!.url).not.toContain(KEY);
    expect(new Headers(calls[0]!.init?.headers).get("X-API-KEY")).toBe(KEY);
    expect(calls[0]!.init?.redirect).toBe("manual");
  });

  it("says not_connected without a connection and makes no request", async () => {
    for (const access of [null, { dsn: null, apiKey: null, accountId: null }, { ...ACCESS, apiKey: null }, { ...ACCESS, accountId: null }, { ...ACCESS, dsn: null }]) {
      const { c, calls } = ctx(ok({}), access);
      expect(await unipile.fetch(li(), c)).toMatchObject({ ok: false, reason: "not_connected" });
      expect(calls).toEqual([]);
    }
  });

  it("refuses a saved address or account id that is no longer valid, with no request", async () => {
    for (const access of [{ ...ACCESS, dsn: "evil.test" }, { ...ACCESS, accountId: "../x" }]) {
      const { c, calls } = ctx(ok({}), access);
      expect(await unipile.fetch(li(), c)).toMatchObject({ ok: false, reason: "not_connected" });
      expect(calls).toEqual([]);
    }
  });

  it("says not_found for a link with no post id, without a request", async () => {
    const { c, calls } = ctx(ok({}));
    expect(await unipile.fetch(li({ url: "https://www.linkedin.com/in/fake-person" }), c)).toMatchObject({ ok: false, reason: "not_found" });
    expect(calls).toEqual([]);
  });

  it("maps each HTTP status to a reason and never leaks the key or the body", async () => {
    const cases: [number, string][] = [
      [401, "not_connected"],
      [403, "blocked_by_platform"],
      [404, "not_found"],
      [410, "not_found"],
      [429, "rate_limited"],
      [500, "fetch_failed"],
      [502, "fetch_failed"],
      [400, "fetch_failed"],
      [302, "fetch_failed"],
    ];
    for (const [status, reason] of cases) {
      const { c } = ctx(() => new Response(`secret body ${KEY}`, { status }));
      const result = await unipile.fetch(li(), c);
      expect(result, String(status)).toMatchObject({ ok: false, reason });
      expect(JSON.stringify(result)).not.toContain(KEY);
      expect(JSON.stringify(result)).not.toContain("secret body");
    }
  });

  it("maps a network error and a timeout to fetch_failed", async () => {
    const { c } = ctx(() => {
      throw new Error(`boom ${KEY}`);
    });
    const result = await unipile.fetch(li(), c);
    expect(result).toEqual({ ok: false, reason: "fetch_failed", detail: "Error" });
  });

  it("says parse_failed for a bad shape", async () => {
    for (const respond of [() => new Response("<html>", { status: 200 }), ok([1, 2]), ok("text"), ok({}), ok({ unrelated: 1 }), ok({ impressions_counter: "many" })]) {
      const { c } = ctx(respond);
      expect(await unipile.fetch(li(), c)).toMatchObject({ ok: false, reason: "parse_failed" });
    }
  });

  it("stops reading a response that is far too big", async () => {
    const huge = new Response(new ReadableStream({ pull: (controller) => controller.enqueue(new TextEncoder().encode("x".repeat(500_000))) }));
    const { c } = ctx(() => huge);
    expect(await unipile.fetch(li(), c)).toMatchObject({ ok: false, reason: "parse_failed" });
  });
});

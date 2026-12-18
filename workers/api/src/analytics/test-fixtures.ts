import { createRobotsGate } from "./robots.ts";
import type { AssetRef, SourceContext } from "./types.ts";

/** Fake pages only: invented ids, invented numbers. No test ever touches a real platform. */
export const FAKE_YOUTUBE_PAGE = `<!DOCTYPE html><html><head><title>Fake episode - YouTube</title></head><body>
<script>var ytInitialPlayerResponse = {"videoDetails":{"videoId":"fakeVid0001","title":"Fake episode","lengthSeconds":"2700","viewCount":"48213","shortDescription":"A fake description"},
"microformat":{"playerMicroformatRenderer":{"externalVideoId":"fakeVid0001","likeCount":"913","canonicalUrl":"https://www.youtube.com/watch?v=fakeVid0001"}}};
var ytInitialData = {"related":[{"videoRenderer":{"videoId":"other000002","viewCount":"999999"}}]};</script></body></html>`;

export const FAKE_YOUTUBE_NO_NUMBERS = `<html><body><script>var ytInitialPlayerResponse = {"playabilityStatus":{"status":"LOGIN_REQUIRED"}};</script></body></html>`;

export const FAKE_POST_PAGE = `<html><head><script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org",
  "@type": "SocialMediaPosting",
  headline: "A fake post",
  interactionStatistic: [
    { "@type": "InteractionCounter", interactionType: "https://schema.org/LikeAction", userInteractionCount: 41 },
    { "@type": "InteractionCounter", interactionType: "https://schema.org/CommentAction", userInteractionCount: "7" },
  ],
  comment: [{ "@type": "Comment", interactionStatistic: { interactionType: "https://schema.org/LikeAction", userInteractionCount: 3 } }],
})}</script></head><body>A fake post</body></html>`;

export const FAKE_PLAIN_PAGE = "<html><head><title>Just a page</title></head><body>No numbers here</body></html>";

export const OPEN_ROBOTS = "User-agent: *\nDisallow: /private/\n";

export const asset = (over: Partial<AssetRef> = {}): AssetRef => ({
  id: "a1",
  url: "https://www.youtube.com/watch?v=fakeVid0001",
  platform: "youtube",
  kind: "episode",
  published_at: "2026-03-01T09:00:00Z",
  ...over,
});

export interface FakeSite {
  status?: number;
  body?: string;
  contentType?: string;
  /** What `response.url` reports after redirects. */
  finalUrl?: string;
  throws?: boolean;
}

/** A fetch that answers from a table of url -> page, records every call, and 404s anything it doesn't know. */
export function fakeFetch(pages: Record<string, FakeSite | string>) {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    const headers = new Headers(init?.headers);
    if (!headers.get("User-Agent")?.startsWith("day35-analytics")) throw new Error("missing user agent");
    const page = pages[url];
    const site: FakeSite = typeof page === "string" ? { body: page } : (page ?? { status: 404, body: "" });
    if (site.throws) throw new Error("boom");
    const response = new Response(site.body ?? "", {
      status: site.status ?? 200,
      headers: { "Content-Type": site.contentType ?? (url.endsWith("robots.txt") ? "text/plain" : "text/html; charset=utf-8") },
    });
    Object.defineProperty(response, "url", { value: site.finalUrl ?? url });
    return response;
  }) as typeof fetch;
  return { fetch: fn, calls };
}

export function context(pages: Record<string, FakeSite | string>, now = "2026-12-18T10:00:30.000Z"): { ctx: SourceContext; calls: string[] } {
  const { fetch: fetchFn, calls } = fakeFetch(pages);
  return { ctx: { fetch: fetchFn, robots: createRobotsGate(fetchFn), now: () => new Date(now) }, calls };
}

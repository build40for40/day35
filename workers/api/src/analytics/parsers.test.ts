import { describe, expect, it } from "vitest";
import { parseStructuredData, parseYouTube } from "./parsers.ts";
import { FAKE_PLAIN_PAGE, FAKE_POST_PAGE, FAKE_YOUTUBE_NO_NUMBERS, FAKE_YOUTUBE_PAGE } from "./test-fixtures.ts";

describe("parseYouTube", () => {
  it("reads the video's own views and likes, not other videos on the page", () => {
    expect(parseYouTube(FAKE_YOUTUBE_PAGE)).toEqual({ views: 48213, likes: 913 });
  });

  it("gives views only when likes are hidden, and null when there is nothing", () => {
    expect(parseYouTube(FAKE_YOUTUBE_PAGE.replace('"likeCount":"913",', ""))).toEqual({ views: 48213 });
    expect(parseYouTube(FAKE_YOUTUBE_NO_NUMBERS)).toBeNull();
    expect(parseYouTube("")).toBeNull();
  });
});

describe("parseStructuredData", () => {
  it("reads likes and comments from the main item and ignores nested comments", () => {
    expect(parseStructuredData(FAKE_POST_PAGE)).toEqual({ likes: 41, comments: 7 });
  });

  it("reads legacy interactionCount and @graph", () => {
    const html = `<script type="application/ld+json">{"@graph":[{"@type":"Article","interactionCount":["UserPlays:1200","UserComments:5"]}]}</script>`;
    expect(parseStructuredData(html)).toEqual({ views: 1200, comments: 5 });
  });

  it("drops a metric the page contradicts itself about", () => {
    const html = `<script type="application/ld+json">[{"@type":"Article","interactionStatistic":{"interactionType":"LikeAction","userInteractionCount":1}},{"@type":"WebPage","interactionStatistic":[{"interactionType":"LikeAction","userInteractionCount":2},{"interactionType":"CommentAction","userInteractionCount":4}]}]</script>`;
    expect(parseStructuredData(html)).toEqual({ comments: 4 });
  });

  it("survives broken JSON and pages with no data", () => {
    expect(parseStructuredData(`<script type="application/ld+json">{nope</script>`)).toBeNull();
    expect(parseStructuredData(FAKE_PLAIN_PAGE)).toBeNull();
  });
});

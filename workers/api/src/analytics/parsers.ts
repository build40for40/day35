import { cleanMetrics, type MetricKey, type Metrics } from "./metrics.ts";

const num = (text: string | undefined): number | null => (text !== undefined && /^\d{1,15}$/.test(text) ? Number(text) : null);

/**
 * What a signed-out YouTube watch page carries. Views come from the video's own `videoDetails`, likes from the
 * microformat block that names the same video id, so numbers for other videos on the page can't be picked up.
 */
export function parseYouTube(html: string): Metrics | null {
  const idMatch = /"videoDetails":\{"videoId":"([\w-]{6,20})"/.exec(html);
  if (!idMatch) return null;
  const id = idMatch[1]!;
  const rest = html.slice(idMatch.index, idMatch.index + 40_000);
  const views = num(/"viewCount":"(\d+)"/.exec(rest)?.[1]);
  const likes = num(new RegExp(`"externalVideoId":"${id}","likeCount":"(\\d+)"`).exec(html)?.[1]);
  const metrics = cleanMetrics({ views, likes });
  return Object.keys(metrics).length > 0 ? metrics : null;
}

const INTERACTION: Record<string, MetricKey> = {
  likeaction: "likes",
  userlikes: "likes",
  commentaction: "comments",
  usercomments: "comments",
  shareaction: "shares",
  watchaction: "views",
  viewaction: "views",
  listenaction: "views",
  userplays: "views",
  userviews: "views",
};

const MAIN_TYPES = new Set([
  "article",
  "blogposting",
  "newsarticle",
  "socialmediaposting",
  "discussionforumposting",
  "videoobject",
  "audioobject",
  "podcastepisode",
  "webpage",
  "creativework",
]);

function typeName(value: unknown): string {
  const text = typeof value === "string" ? value : value && typeof value === "object" ? String((value as Record<string, unknown>)["@type"] ?? "") : "";
  return text.split("/").pop()!.toLowerCase();
}

function nodesOf(json: unknown): Record<string, unknown>[] {
  if (Array.isArray(json)) return json.flatMap(nodesOf);
  if (json && typeof json === "object") {
    const node = json as Record<string, unknown>;
    return [node, ...(Array.isArray(node["@graph"]) ? nodesOf(node["@graph"]) : [])];
  }
  return [];
}

function countsOf(node: Record<string, unknown>): Metrics {
  const out: Metrics = {};
  const stats = node.interactionStatistic;
  for (const stat of Array.isArray(stats) ? stats : stats ? [stats] : []) {
    if (!stat || typeof stat !== "object") continue;
    const key = INTERACTION[typeName((stat as Record<string, unknown>).interactionType)];
    const raw = (stat as Record<string, unknown>).userInteractionCount;
    const value = typeof raw === "number" ? raw : typeof raw === "string" ? num(raw.replaceAll(",", "")) : null;
    if (key && typeof value === "number") out[key] = value;
  }
  const legacy = node.interactionCount;
  for (const entry of Array.isArray(legacy) ? legacy : legacy ? [legacy] : []) {
    const [label, count] = String(entry).split(":");
    const key = INTERACTION[(label ?? "").trim().toLowerCase()];
    const value = num(count?.trim());
    if (key && value !== null) out[key] = value;
  }
  return out;
}

/**
 * Counts a page publishes as schema.org structured data (JSON-LD) on its main item. Only top level nodes of an
 * article, post, video, audio or page type count, never nested comments. If two nodes disagree about a metric,
 * that metric is dropped: we'd rather say nothing than pick one.
 */
export function parseStructuredData(html: string): Metrics | null {
  const blocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const seen: Partial<Record<MetricKey, Set<number>>> = {};
  for (const block of blocks) {
    let json: unknown;
    try {
      json = JSON.parse(block[1]!);
    } catch {
      continue;
    }
    for (const node of nodesOf(json)) {
      const types = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
      if (!types.some((t) => MAIN_TYPES.has(typeName(t)))) continue;
      for (const [key, value] of Object.entries(countsOf(node)) as [MetricKey, number][]) (seen[key] ??= new Set()).add(value);
    }
  }
  const metrics: Metrics = {};
  for (const [key, values] of Object.entries(seen) as [MetricKey, Set<number>][]) if (values.size === 1) metrics[key] = [...values][0]!;
  const clean = cleanMetrics(metrics);
  return Object.keys(clean).length > 0 ? clean : null;
}

import { BROADNESS, REVIEW_THRESHOLD } from "./enums.ts";
import type { StoredAsset } from "./asset.ts";
import type { ExtractedAsset } from "./asset.ts";
import type { Topic } from "./tenant.ts";

type AnyAsset = ExtractedAsset | StoredAsset;

export type Test = "reach" | "mixed" | "hesitation" | "overrides";

export type TopicBroadness = {
  topic: string;
  /** Times the topic is used: once per moment tag, and once per asset tag on an asset with no moments. */
  uses: number;
  momentShare: number;
  assets: number;
  assetShare: number;
  hesitantShare: number;
  overrideShare: number;
  tests: Test[];
  flagged: boolean;
};

export type BroadnessReport = {
  rows: TopicBroadness[];
  /** Topics used fewer times than `BROADNESS.minUsesToKeep`, which are candidates to merge back into their parent. */
  tooNarrow: string[];
};

export type Unsorted = { assetId: string; momentStartMs: number | null; parent: string };

/**
 * Which topics are too broad. It measures reach, hesitation and overrides from the extracted records.
 * The fourth test, whether a topic's contents are really different things, needs an agent to read them,
 * so pass the topic ids it judged as `mixed`. A topic is flagged when two tests fail.
 * Only top-level topics are tested, because topics go two levels at most.
 */
export function broadness(assets: readonly AnyAsset[], topics: readonly Topic[], mixed: ReadonlySet<string> = new Set()): BroadnessReport {
  const uses = new Map<string, { confidence: number }[]>();
  const assetsWith = new Map<string, Set<string>>();
  const removed = new Map<string, number>();
  let items = 0;
  const use = (topic: string, confidence: number, assetId: string) => {
    (uses.get(topic) ?? uses.set(topic, []).get(topic)!).push({ confidence });
    (assetsWith.get(topic) ?? assetsWith.set(topic, new Set()).get(topic)!).add(assetId);
  };

  for (const asset of assets) {
    if (asset.moments.length > 0) {
      for (const moment of asset.moments) {
        items += 1;
        for (const t of moment.topics) use(t.topic, t.confidence, asset.id);
      }
    } else {
      items += 1;
      for (const t of asset.topics) use(t.topic, t.confidence, asset.id);
    }
    if ("tag_history" in asset) {
      for (const change of asset.tag_history) {
        for (const topic of change.from) if (!change.to.includes(topic)) removed.set(topic, (removed.get(topic) ?? 0) + 1);
      }
    }
  }

  const rows: TopicBroadness[] = topics
    .filter((topic) => topic.parent_id === null)
    .map((topic) => {
      const list = uses.get(topic.id) ?? [];
      const gone = removed.get(topic.id) ?? 0;
      const assetCount = assetsWith.get(topic.id)?.size ?? 0;
      const momentShare = items === 0 ? 0 : list.length / items;
      const assetShare = assets.length === 0 ? 0 : assetCount / assets.length;
      const hesitantShare = list.length === 0 ? 0 : list.filter((u) => u.confidence < REVIEW_THRESHOLD).length / list.length;
      const overrideShare = list.length + gone === 0 ? 0 : gone / (list.length + gone);
      const tests: Test[] = [];
      if (momentShare > BROADNESS.maxMomentShare || assetShare > BROADNESS.maxAssetShare) tests.push("reach");
      if (mixed.has(topic.id)) tests.push("mixed");
      if (hesitantShare > BROADNESS.maxHesitantShare) tests.push("hesitation");
      if (overrideShare > BROADNESS.maxOverrideShare) tests.push("overrides");
      return { topic: topic.id, uses: list.length, momentShare, assets: assetCount, assetShare, hesitantShare, overrideShare, tests, flagged: tests.length >= BROADNESS.testsToFlag };
    });

  return { rows, tooNarrow: rows.filter((row) => row.uses < BROADNESS.minUsesToKeep).map((row) => row.topic) };
}

/**
 * Items tagged only with a parent that now has sub-topics. After a split these are the items still to sort.
 * A parent stays a real tag, so this is a to-do list and not an error.
 */
export function unsorted(assets: readonly AnyAsset[], topics: readonly Topic[]): Unsorted[] {
  const children = new Map<string, Set<string>>();
  for (const topic of topics) if (topic.parent_id !== null) (children.get(topic.parent_id) ?? children.set(topic.parent_id, new Set()).get(topic.parent_id)!).add(topic.id);

  const out: Unsorted[] = [];
  const check = (tags: { topic: string }[], assetId: string, momentStartMs: number | null) => {
    const ids = new Set(tags.map((t) => t.topic));
    for (const parent of ids) {
      const kids = children.get(parent);
      if (kids && ![...kids].some((kid) => ids.has(kid))) out.push({ assetId, momentStartMs, parent });
    }
  };
  for (const asset of assets) {
    check(asset.topics, asset.id, null);
    for (const moment of asset.moments) check(moment.topics, asset.id, moment.start_ms);
  }
  return out;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

export function formatBroadness(report: BroadnessReport): string {
  const lines = ["Topic broadness (top-level topics, most used first)"];
  for (const row of [...report.rows].sort((a, b) => b.uses - a.uses)) {
    const flag = row.flagged ? "  TOO BROAD, propose a split" : row.tests.length > 0 ? "  watch" : "";
    lines.push(
      `  ${row.topic}: ${row.uses} uses, ${pct(row.momentShare)} of moments, ${row.assets} assets (${pct(row.assetShare)}), ${pct(row.hesitantShare)} hesitant, ${pct(row.overrideShare)} overridden${row.tests.length ? ` [${row.tests.join(", ")}]` : ""}${flag}`,
    );
  }
  if (report.tooNarrow.length > 0) lines.push(`Used fewer than ${BROADNESS.minUsesToKeep} times, candidates to merge back: ${report.tooNarrow.join(", ")}`);
  return lines.join("\n");
}

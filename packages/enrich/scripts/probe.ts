// Live check of every provider on fake English and French text. Skips a provider whose key isn't set.
// Run: VOYAGE_API_KEY=... TYPESAFE_API_KEY=... ANTHROPIC_API_KEY=... pnpm --filter @day35/enrich probe
import {
  createAnthropic,
  createTypeSafe,
  createVoyage,
  decideMatch,
  judgeMatch,
  summariseChunks,
  tagChunkTopics,
  type MatchAsset,
} from "../src/index.ts";

const passages = [
  {
    ordinal: 1,
    text: "We closed a pretend seed round of four million from two imaginary funds. The hardest part was convincing them that a lab prototype could become a product within two years.",
  },
  {
    ordinal: 2,
    text: "Nous avons levé quatre millions d'euros fictifs pour notre start-up imaginaire de puces photoniques. Les investisseurs voulaient surtout comprendre le calendrier industriel.",
  },
  {
    ordinal: 3,
    text: "Our first ten hires were all engineers. Looking back, we should have hired someone for sales much earlier.",
  },
  {
    ordinal: 4,
    text: "Le recrutement a été le vrai défi : trouver des ingénieurs en optique qui acceptent de quitter un grand groupe pour une jeune pousse.",
  },
];

const topics = [
  { id: "fundraising", label_en: "Fundraising", belongs: "Raising money from investors: rounds, terms, pitching.", not_belongs: "Public grants." },
  { id: "deeptech", label_en: "Deep tech", belongs: "Companies built on hard science or engineering, such as chips or new materials.", not_belongs: "Ordinary software apps." },
  { id: "hiring", label_en: "Hiring and team building", belongs: "Recruiting people and shaping a founding team.", not_belongs: null },
];

const episode: MatchAsset = {
  id: "probe-yt-7",
  kind: "episode",
  platform: "youtube",
  title: "Ep. 7: A pretend photonics founder on raising her first round",
  published_at: "2026-11-02T07:00:00Z",
  show: "test_show",
  episode_number: 7,
  guest: "Camille Exemple",
  text: passages.map((p) => p.text).join(" "),
};
const spotifyCopy: MatchAsset = { ...episode, id: "probe-sp-7", platform: "spotify", published_at: "2026-11-02T09:00:00Z" };
const clip: MatchAsset = {
  ...episode,
  id: "probe-short-7",
  kind: "short",
  title: "Why investors cared about the factory timeline #shorts",
  published_at: "2026-11-05T12:00:00Z",
  text: passages[1]!.text,
};
const otherEpisode: MatchAsset = {
  ...episode,
  id: "probe-yt-8",
  title: "Ep. 8: An invented climate fund on carbon markets",
  episode_number: 8,
  published_at: "2026-11-09T07:00:00Z",
  guest: "Jordan Sample",
  text: "Today we talk about carbon credits with a fictional climate investor, and why most offsets are hard to verify.",
};

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! ** 2;
    nb += b[i]! ** 2;
  }
  return dot / Math.sqrt(na * nb);
}

async function probeVoyage(apiKey: string) {
  const voyage = createVoyage({ apiKey });
  const docs = await voyage.embed(passages.map((p) => p.text), "document");
  console.log(`embed: ${docs.length} vectors of ${docs[0]!.length} dimensions`);

  const queries = ["how did they raise money?", "comment ont-ils recruté leurs ingénieurs ?"];
  const queryVectors = await voyage.embed(queries, "query");
  queries.forEach((query, q) => {
    const scores = docs.map((doc, d) => `#${passages[d]!.ordinal} ${cosine(queryVectors[q]!, doc).toFixed(3)}`);
    console.log(`cosine for "${query}": ${scores.join(", ")}`);
  });

  for (const query of queries) {
    const ranked = await voyage.rerank(query, passages.map((p) => p.text), 4);
    console.log(`rerank "${query}": ${ranked.map((r) => `#${passages[r.index]!.ordinal} ${r.score.toFixed(3)}`).join(", ")}`);
  }
}

async function probeTypeSafe(apiKey: string) {
  const judge = createTypeSafe({ apiKey });
  for (const passage of passages) {
    const { scores, kept } = await tagChunkTopics(judge, passage.text, topics);
    console.log(
      `topics #${passage.ordinal}: ${scores.map((s) => `${s.topic_id} ${s.score.toFixed(2)}`).join(", ")} -> kept ${kept.map((k) => k.topic_id).join(", ") || "none"}`,
    );
  }
  for (const [label, other] of [
    ["spotify copy", spotifyCopy],
    ["short clip", clip],
    ["different episode", otherEpisode],
  ] as const) {
    const scores = await judgeMatch(judge, episode, other);
    const decision = decideMatch(scores);
    console.log(
      `match ${label}: same_content ${scores.same_content.toFixed(2)}, same_guest ${scores.same_guest.toFixed(2)}, clip_of ${scores.clip_of.toFixed(2)} -> ${decision.decision}${decision.clip ? " (clip)" : ""}`,
    );
  }
}

async function probeAnthropic(apiKey: string) {
  const summaries = await summariseChunks(createAnthropic({ apiKey }), episode, passages);
  for (const [ordinal, summary] of summaries) console.log(`summary #${ordinal}: ${summary}`);
}

const providers = [
  ["Voyage", "VOYAGE_API_KEY", probeVoyage],
  ["TypeSafe", "TYPESAFE_API_KEY", probeTypeSafe],
  ["Anthropic", "ANTHROPIC_API_KEY", probeAnthropic],
] as const;

let failed = false;
for (const [name, variable, probe] of providers) {
  const key = process.env[variable];
  if (!key) {
    console.log(`\n${name}: skipped, ${variable} is not set`);
    continue;
  }
  console.log(`\n${name}:`);
  try {
    await probe(key);
  } catch (error) {
    failed = true;
    console.error(`${name} failed:`, error instanceof Error ? error.message : error);
  }
}
if (failed) process.exitCode = 1;

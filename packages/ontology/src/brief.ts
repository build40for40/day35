import type { Topic } from "./tenant.ts";
import { REVIEW_THRESHOLD } from "./enums.ts";

export interface BriefOptions {
  /** The tenant's name, for the heading. */
  tenant: string;
  /** Two or three sentences on who publishes the content and what it is. */
  about: string;
  /** What the extra transcripts look like: speakers, quality, language. One or two sentences. */
  transcriptNote?: string;
  /** The tenant's topic list. */
  topics: Topic[];
  /** The version of that list, written into the brief so output says which list it used. */
  topicListVersion: number;
  /**
   * Two facets in one list. Topics whose id starts with this prefix (for example "for_") say what a whole asset is for and are used only
   * as asset topics. All the others are used only on segments. Leave it out when the tenant has a single facet.
   */
  assetPrefix?: string;
}

const row = (topic: Topic, indent = "") => {
  const text = topic.not_belongs ? `${topic.belongs} Not: ${topic.not_belongs}` : topic.belongs;
  return `| ${indent}\`${topic.id}\` | ${text.replaceAll("|", "/")} |`;
};

/** The topic table: each top-level topic, then its sub-topics under it. */
export function topicTable(topics: Topic[]): string {
  const rows: string[] = [];
  for (const parent of topics.filter((topic) => topic.parent_id === null)) {
    const children = topics.filter((topic) => topic.parent_id === parent.id);
    rows.push(
      children.length > 0
        ? row({ ...parent, belongs: `${parent.belongs} Has sub-topics: ${children.map((child) => child.id).join(", ")}. Use a sub-topic when one fits, the parent only when none does.` })
        : row(parent),
    );
    for (const child of children) rows.push(row(child).replace(`\`${child.id}\``, `\`${child.id}\` (sub-topic of \`${parent.id}\`)`));
  }
  return `| id | what belongs |\n| --- | --- |\n${rows.join("\n")}`;
}

function twoFacetTables(assetTopics: Topic[], segmentTopics: Topic[]): string {
  return `## The approved topic lists (use these ids only, exactly as written)

There are two lists, and each has its own job. Parent topics and sub-topics go two levels at most. Prefer a sub-topic when one fits, and do not use a parent just because its sub-topic is also there.

### Asset topics: what the whole asset is for (use in \`asset_topics\` only)

${topicTable(assetTopics)}

### Segment topics: what is being discussed in a stretch (use in \`segments\` only)

${topicTable(segmentTopics)}`;
}

/**
 * The brief an agent reads before tagging one asset's transcript. It is the part of the method that does not change between
 * tenants: how to segment, how honest to be with confidence, what to do when nothing fits. Only the topic list, the description
 * and the transcript note are the tenant's.
 */
export function buildBrief(options: BriefOptions): string {
  const { tenant, about, transcriptNote, topics, topicListVersion, assetPrefix } = options;
  const assetTopics = assetPrefix ? topics.filter((topic) => topic.id.startsWith(assetPrefix)) : [];
  const segmentTopics = assetPrefix ? topics.filter((topic) => !topic.id.startsWith(assetPrefix)) : topics;
  const twoFacets = assetTopics.length > 0;
  const careful = [...segmentTopics, ...assetTopics].filter((topic) => topic.not_belongs !== null).map((topic) => `\`${topic.id}\``);
  const overApplied =
    careful.length > 0
      ? `6. **Easy to over-apply:** ${careful.join(", ")} each carry a "Not:" warning in the table. Follow the narrow definition. A topic that fits almost any conversation is the one to doubt.\n`
      : "";
  return `# Tagging brief: ${tenant} (topic list version ${topicListVersion})

${about}${transcriptNote ? ` ${transcriptNote}` : ""} Read the transcript in whatever language it is in, but write every summary, reason and note in English. Topic ids stay exactly as listed.

${twoFacets ? twoFacetTables(assetTopics, segmentTopics) : `## The approved topic list (use these ids only, exactly as written)

The list has parent topics and sub-topics, two levels at most. Prefer a sub-topic when one fits, and do not use a parent just because its sub-topic is also there.

${topicTable(topics)}`}

## What to produce

Read the transcript file you are given (each line is \`[hh:mm:ss] text\`). Then write ONE JSON file to the output path you are given, and reply with a 3 to 5 line summary.

\`\`\`json
{
  "asset": "the asset id or number you were given",
  "topic_list_version": ${topicListVersion},
  "asset_topics": [{ "topic": "an_id_from_the_list", "confidence": 0.8, "reason": "short phrase" }],
  "segments": [
    {
      "start": "00:00:00",
      "end": "00:06:30",
      "summary": "One plain sentence on what is discussed.",
      "topics": [{ "topic": "an_id_from_the_list", "confidence": 0.7 }],
      "clip_worthy": false
    }
  ],
  "topic_suggestions": [{ "label": "short phrase", "why": "short reason", "where": "00:12:00" }],
  "no_fit": [{ "start": "00:20:00", "end": "00:24:00", "what": "what was discussed that no topic covers" }],
  "notes": "Anything unclear, such as garbled names or a segment you were unsure how to split."
}
\`\`\`

## Rules

1. **Segments** follow the conversation: start a new one when the subject shifts. Aim for roughly 8 to 15 per hour, each covering at least 2 minutes. Segments must cover the whole asset in order, with no gaps, and the last \`end\` is the final timestamp in the file.
2. ${twoFacets ? "**Topics per segment:** 0 to 2, from the segment table only. **Topics per asset:** 1 to 2, from the asset table only, which say what the whole asset is for. Never put an asset topic on a segment or a segment topic on the asset, even when one seems to fit." : "**Topics per segment:** 0 to 2, from the list above only. **Topics per asset:** 1 to 3, the main thread of the whole asset, not every topic that was mentioned."}
3. **Confidence** is between 0 and 1. Be honest: 0.9 or more means the segment is clearly about this, 0.5 means you are unsure, and anything below ${REVIEW_THRESHOLD} goes to a person for review. Do not make everything high.
4. **Never invent.** Tag only what is said in the transcript. Do not use outside knowledge about the people or companies. If a name or term is garbled, say so in \`notes\` rather than guessing.
5. **When nothing fits,** leave \`topics\` empty and describe the segment under \`no_fit\`. If a recurring subject deserves its own topic, add it to \`topic_suggestions\`. Do not stretch an existing topic to cover it.
${overApplied}7. **\`clip_worthy\`:** true only for a segment that would work as a standalone short clip: a clear single idea, a strong claim or a memorable story.
8. **Quotes:** do not copy more than 12 words in a row from the transcript anywhere in your output.
9. Do not change any file other than your output file, and do not save the transcript anywhere else.
`;
}

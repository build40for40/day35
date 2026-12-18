import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

export const SUMMARY_MODEL = "claude-haiku-5-5";

const SYSTEM = [
  "You summarise passages from one podcast episode, video, newsletter or post, so people searching a content library can tell at a glance what each passage covers.",
  "For each passage, write one or two plain sentences saying what is discussed: the claim, story or idea, and who makes it when the passage says.",
  "Write each summary in the language the passage is written in, so a French passage gets a French summary.",
  "Use only what the passage says. Return exactly one summary for every ordinal you are given.",
].join("\n");

const SummariesSchema = z.object({
  summaries: z.array(z.object({ ordinal: z.number().int(), summary: z.string() })),
});

export interface SummaryWork {
  title: string;
  show: string | null;
  guest: string | null;
}

export interface SummaryChunk {
  ordinal: number;
  text: string;
}

export type ChunkSummaries = Map<number, string>;

export interface AnthropicOptions {
  apiKey: string;
  fetch?: typeof fetch;
}

export function createAnthropic(options: AnthropicOptions): Anthropic {
  return new Anthropic({ apiKey: options.apiKey, fetch: options.fetch });
}

export class SummaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SummaryError";
  }
}

export async function summariseChunks(
  client: Anthropic,
  work: SummaryWork,
  chunks: readonly SummaryChunk[],
): Promise<ChunkSummaries> {
  if (chunks.length === 0) return new Map();
  const response = await client.messages.create({
    model: SUMMARY_MODEL,
    max_tokens: 16000,
    output_config: { effort: "low", format: zodOutputFormat(SummariesSchema) },
    system: SYSTEM,
    messages: [{ role: "user", content: JSON.stringify({ work, passages: chunks }, null, 2) }],
  });
  if (response.stop_reason !== "end_turn") {
    throw new SummaryError(`Summary call stopped with ${response.stop_reason}`);
  }
  const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  const parsed = SummariesSchema.safeParse(safeJson(text));
  if (!parsed.success) throw new SummaryError("Summary call returned output that doesn't match the schema");

  const wanted = new Set(chunks.map((chunk) => chunk.ordinal));
  const summaries: ChunkSummaries = new Map();
  for (const { ordinal, summary } of parsed.data.summaries) {
    if (wanted.has(ordinal) && summary.trim() !== "") summaries.set(ordinal, summary.trim());
  }
  const missing = [...wanted].filter((ordinal) => !summaries.has(ordinal));
  if (missing.length > 0) throw new SummaryError(`No summary for chunk ordinals ${missing.join(", ")}`);
  return summaries;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

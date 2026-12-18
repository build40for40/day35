import type { Chunk, MomentSpan } from "./types.ts";

function containing(at: number, moments: readonly MomentSpan[]): string | null {
  return moments.find((moment) => moment.start_ms <= at && at < moment.end_ms)?.id ?? null;
}

/** Each chunk's moment id, in the order of `chunks`: the moment its time range overlaps most, or null. */
export function assignMoments(chunks: readonly Chunk[], moments: readonly MomentSpan[]): (string | null)[] {
  return chunks.map((chunk) => {
    if (chunk.timing !== "exact" || chunk.startMs === null || chunk.endMs === null) return null;
    if (chunk.endMs === chunk.startMs) return containing(chunk.startMs, moments);

    let best: string | null = null;
    let most = 0;
    for (const moment of moments) {
      const shared = Math.min(chunk.endMs, moment.end_ms) - Math.max(chunk.startMs, moment.start_ms);
      if (shared > most) {
        best = moment.id;
        most = shared;
      }
    }
    return best;
  });
}

export const RRF_K = 60;

export interface Fused {
  id: string;
  score: number;
  /** 1-based rank in each input list, or null when the list didn't have it. */
  ranks: (number | null)[];
}

/** Reciprocal rank fusion: each id scores the sum of `1 / (k + rank)` over the lists it appears in. */
export function fuse(lists: string[][], k = RRF_K): Fused[] {
  const fused = new Map<string, Fused>();
  lists.forEach((list, listIndex) => {
    list.forEach((id, i) => {
      const entry = fused.get(id) ?? { id, score: 0, ranks: lists.map(() => null) };
      if (entry.ranks[listIndex] !== null) return;
      entry.ranks[listIndex] = i + 1;
      entry.score += 1 / (k + i + 1);
      fused.set(id, entry);
    });
  });
  return [...fused.values()].sort((a, b) => b.score - a.score || bestRank(a) - bestRank(b));
}

const bestRank = (f: Fused) => Math.min(...f.ranks.map((r) => r ?? Infinity));

/**
 * Turns free text into an FTS5 query that matches any of its words. Each word is quoted, so
 * operators and punctuation in the text are never parsed as query syntax.
 */
export function ftsQuery(text: string, maxTerms = 32): string | null {
  const words = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter((w) => w.length > 1);
  if (words.length === 0) return null;
  return words
    .slice(0, maxTerms)
    .map((w) => `"${w}"`)
    .join(" OR ");
}

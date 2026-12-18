export type VectorFilter = VectorizeVectorMetadataFilter;

export interface VectorMatch {
  id: string;
  score: number;
}

export interface VectorQuery {
  topK: number;
  /** The tenant id. */
  namespace: string;
  filter?: VectorFilter;
}

/** The slice of the `VECTORS` binding search needs, so tests can swap in `memoryVectorIndex`. */
export interface VectorIndex {
  query(vector: number[], options: VectorQuery): Promise<VectorMatch[]>;
}

export function vectorizeIndex(binding: VectorizeIndex): VectorIndex {
  return {
    async query(vector, { topK, namespace, filter }) {
      const { matches } = await binding.query(vector, { topK, namespace, filter, returnMetadata: "none" });
      return matches.map(({ id, score }) => ({ id, score }));
    },
  };
}

export const chunkVectorId = (chunkId: string) => `c:${chunkId}`;
export const memberVectorId = (memberId: string) => `m:${memberId}`;

export function idFromVector(vectorId: string, prefix: "c" | "m"): string | null {
  return vectorId.startsWith(`${prefix}:`) ? vectorId.slice(prefix.length + 1) : null;
}

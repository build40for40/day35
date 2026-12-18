import { textHash } from "@day35/chunker";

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
/** Vector ids are unique across the index, not per namespace, so a member's id hashes its tenant in. */
export const memberVectorId = async (tenantId: string, memberId: string): Promise<string> =>
  `m:${(await textHash(`${tenantId}\u0000${memberId}`)).slice(0, 32)}`;

export function idFromVector(vectorId: string, prefix: "c"): string | null {
  return vectorId.startsWith(`${prefix}:`) ? vectorId.slice(prefix.length + 1) : null;
}

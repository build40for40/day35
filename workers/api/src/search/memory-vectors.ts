import type { VectorFilter, VectorIndex, VectorQuery } from "./vectors.ts";

type Metadata = Record<string, string | number | boolean>;

export interface StoredVector {
  id: string;
  namespace: string;
  values: number[];
  metadata?: Metadata;
}

/**
 * An in-memory stand-in for Vectorize: cosine similarity, namespaces and the metadata filter
 * operators. Unlike Vectorize it leaves out vectors with no similarity at all, so a test can
 * tell a keyword-only hit from a vector hit.
 */
export class MemoryVectorIndex implements VectorIndex {
  readonly #vectors = new Map<string, StoredVector>();
  readonly queries: { vector: number[]; options: VectorQuery }[] = [];

  upsert(vectors: StoredVector[]): void {
    for (const vector of vectors) this.#vectors.set(`${vector.namespace}\u0000${vector.id}`, vector);
  }

  async query(vector: number[], options: VectorQuery) {
    this.queries.push({ vector, options });
    return [...this.#vectors.values()]
      .filter((v) => v.namespace === options.namespace && matches(v.metadata ?? {}, options.filter))
      .map((v) => ({ id: v.id, score: cosine(vector, v.values) }))
      .filter((m) => m.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, options.topK);
  }
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

function matches(metadata: Metadata, filter: VectorFilter | undefined): boolean {
  if (!filter) return true;
  return Object.entries(filter).every(([field, condition]) => {
    const value = metadata[field];
    if (condition === null || typeof condition !== "object") return value === condition;
    return Object.entries(condition).every(([op, operand]) => {
      switch (op) {
        case "$eq":
          return value === operand;
        case "$ne":
          return value !== operand;
        case "$in":
          return (operand as unknown[]).includes(value);
        case "$nin":
          return !(operand as unknown[]).includes(value);
        case "$gt":
          return typeof value === "number" && value > (operand as number);
        case "$gte":
          return typeof value === "number" && value >= (operand as number);
        case "$lt":
          return typeof value === "number" && value < (operand as number);
        case "$lte":
          return typeof value === "number" && value <= (operand as number);
        default:
          throw new Error(`Unsupported filter operator ${op}`);
      }
    });
  });
}

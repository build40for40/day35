import type { VectorIndex } from "./vectors.ts";

/** The Voyage calls and the vector index, injected so tests need no network. `@day35/enrich` implements the first two. */
export interface SearchServices {
  embed(texts: string[], inputType: "query" | "document"): Promise<number[][]>;
  rerank(query: string, documents: string[], topK: number): Promise<{ index: number; score: number }[]>;
  vectors: VectorIndex;
  now?: () => Date;
}

export interface SearchDeps extends SearchServices {
  db: D1Database;
}

export class SearchError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type VectorMetadata = Record<string, string | number | boolean>;

export interface VectorRecord {
  id: string;
  values: number[];
  metadata: VectorMetadata;
}

/** The writes the pipeline makes to the `VECTORS` binding, so tests can swap in a fake. */
export interface VectorStore {
  upsert(namespace: string, vectors: VectorRecord[]): Promise<void>;
  deleteByIds(ids: string[]): Promise<void>;
}

const BATCH = 500;

export function vectorizeStore(binding: VectorizeIndex): VectorStore {
  return {
    async upsert(namespace, vectors) {
      for (let start = 0; start < vectors.length; start += BATCH) {
        await binding.upsert(vectors.slice(start, start + BATCH).map((v) => ({ ...v, namespace })));
      }
    },
    async deleteByIds(ids) {
      for (let start = 0; start < ids.length; start += BATCH) {
        await binding.deleteByIds(ids.slice(start, start + BATCH));
      }
    },
  };
}

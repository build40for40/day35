export const EMBED_MODEL = "voyage-4";
export const EMBED_DIMENSIONS = 1024;
export const RERANK_MODEL = "rerank-3";

const API = "https://api.voyageai.com/v1";

export type InputType = "query" | "document";

export type Embed = (texts: string[], inputType: InputType) => Promise<number[][]>;

export type Rerank = (
  query: string,
  documents: string[],
  topK: number,
) => Promise<{ index: number; score: number }[]>;

export interface Voyage {
  embed: Embed;
  rerank: Rerank;
}

export interface VoyageOptions {
  apiKey: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  batchSize?: number;
  batchChars?: number;
}

export class VoyageError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(status: number, body: string) {
    super(`Voyage answered ${status}: ${body.slice(0, 300)}`);
    this.name = "VoyageError";
    this.status = status;
    this.body = body;
  }
}

interface EmbeddingsResponse {
  data: { index: number; embedding: number[] }[];
}

interface RerankResponse {
  data: { index: number; relevance_score: number }[];
}

export function createVoyage(options: VoyageOptions): Voyage {
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const maxRetries = options.maxRetries ?? 5;
  const batchSize = options.batchSize ?? 128;
  const batchChars = options.batchChars ?? 200_000;

  async function post<T>(path: string, body: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const response = await doFetch(`${API}${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
      if (response.ok) return (await response.json()) as T;
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= maxRetries) {
        throw new VoyageError(response.status, await response.text());
      }
      await response.body?.cancel();
      await sleep(retryDelay(response.headers.get("retry-after"), attempt));
    }
  }

  const embed: Embed = async (texts, inputType) => {
    const vectors: number[][] = [];
    for (const batch of batches(texts, batchSize, batchChars)) {
      const result = await post<EmbeddingsResponse>("/embeddings", {
        input: batch,
        model: EMBED_MODEL,
        input_type: inputType,
        output_dimension: EMBED_DIMENSIONS,
      });
      const ordered = [...result.data].sort((a, b) => a.index - b.index);
      if (ordered.length !== batch.length) {
        throw new Error(`Voyage returned ${ordered.length} embeddings for ${batch.length} texts`);
      }
      vectors.push(...ordered.map((item) => item.embedding));
    }
    return vectors;
  };

  const rerank: Rerank = async (query, documents, topK) => {
    if (documents.length === 0) return [];
    const result = await post<RerankResponse>("/rerank", {
      query,
      documents,
      model: RERANK_MODEL,
      top_k: Math.min(topK, documents.length),
    });
    return result.data
      .map((item) => ({ index: item.index, score: item.relevance_score }))
      .sort((a, b) => b.score - a.score);
  };

  return { embed, rerank };
}

export function batches(texts: string[], size: number, maxChars: number): string[][] {
  const out: string[][] = [];
  let current: string[] = [];
  let chars = 0;
  for (const text of texts) {
    if (current.length > 0 && (current.length >= size || chars + text.length > maxChars)) {
      out.push(current);
      current = [];
      chars = 0;
    }
    current.push(text);
    chars += text.length;
  }
  if (current.length > 0) out.push(current);
  return out;
}

export function retryDelay(retryAfter: string | null, attempt: number): number {
  const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60_000);
  return Math.min(1000 * 2 ** attempt, 30_000);
}

import { createVoyage, VoyageError } from "@day35/enrich";
import { SearchError, type SearchServices } from "./deps.ts";

/**
 * Voyage for a search someone is waiting on: no retries, so a rate limit comes back at once as a
 * SearchError instead of holding the request for minutes. Ingest keeps the retrying client.
 */
export function searchVoyage(options: { apiKey: string; fetch?: typeof fetch }): Pick<SearchServices, "embed" | "rerank"> {
  const voyage = createVoyage({ ...options, maxRetries: 0 });
  return {
    embed: (texts, inputType) => failFast(voyage.embed(texts, inputType)),
    rerank: (query, documents, topK) => failFast(voyage.rerank(query, documents, topK)),
  };
}

async function failFast<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (!(error instanceof VoyageError)) throw error;
    if (error.status === 429) throw new SearchError(503, "Search is busy right now. Try again in a minute.");
    throw new SearchError(502, `Search failed: the search provider answered ${error.status}. Try again in a minute.`);
  }
}

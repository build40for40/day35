import {
  createAnthropic,
  createTypeSafe,
  createVoyage,
  summariseChunks,
  type Embed,
  type Judge,
  type SummaryChunk,
  type SummaryWork,
} from "@day35/enrich";
import { vectorizeStore, type VectorStore } from "./vectors.ts";

export type PipelineEnv = Env & {
  VOYAGE_API_KEY?: string;
  TYPESAFE_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
};

export type Summarise = (work: SummaryWork, chunks: SummaryChunk[]) => Promise<Map<number, string>>;

export type Log = (event: string, fields?: Record<string, unknown>) => void;

/** The outside services, injected so tests need no network. A null service means its key isn't set. */
export interface PipelineServices {
  vectors: VectorStore;
  embed: Embed | null;
  judge: Judge | null;
  summarise: Summarise | null;
  log: Log;
}

export const jsonLog: Log = (event, fields = {}) => console.log(JSON.stringify({ event, ...fields }));

export function servicesFromEnv(env: PipelineEnv): PipelineServices {
  const anthropic = env.ANTHROPIC_API_KEY ? createAnthropic({ apiKey: env.ANTHROPIC_API_KEY }) : null;
  return {
    vectors: vectorizeStore(env.VECTORS),
    embed: env.VOYAGE_API_KEY ? createVoyage({ apiKey: env.VOYAGE_API_KEY }).embed : null,
    judge: env.TYPESAFE_API_KEY ? createTypeSafe({ apiKey: env.TYPESAFE_API_KEY }) : null,
    summarise: anthropic ? (work, chunks) => summariseChunks(anthropic, work, chunks) : null,
    log: jsonLog,
  };
}

/**
 * A 4xx other than 408 and 429 means retrying won't help (a bad key, a refused request), so the step is
 * skipped and the message acked. Anything else, including network and D1 errors, is worth a retry.
 */
export function isTransient(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status !== "number") return true;
  return status === 408 || status === 429 || status >= 500;
}

/** Runs an outside call. A permanent failure is logged and gives `fallback`; a transient one is rethrown for the queue to retry. */
export async function optional<T>(log: Log, step: string, run: () => Promise<T>, fallback: T, fields: Record<string, unknown> = {}): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isTransient(error)) throw error;
    log("step_failed", { step, ...fields, error: String(error) });
    return fallback;
  }
}

export function skipped(log: Log, step: string, key: string, fields: Record<string, unknown> = {}): void {
  log("step_skipped", { step, reason: `${key} is not set`, ...fields });
}

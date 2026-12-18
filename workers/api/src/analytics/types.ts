import type { Metrics } from "./metrics.ts";

export type Kind = "episode" | "short" | "highlight_video" | "carousel" | "pdf" | "email_digest" | "post" | "other";

export type Platform =
  | "youtube"
  | "spotify"
  | "apple_podcasts"
  | "linkedin"
  | "newsletter"
  | "website"
  | "instagram"
  | "tiktok"
  | "x"
  | "other";

/** Why a source couldn't give numbers. The screen turns each into plain words (see `reasons.ts`). */
export type NotAvailableReason =
  | "not_implemented"
  | "not_connected"
  | "no_public_numbers"
  | "blocked_by_robots"
  | "blocked_by_platform"
  | "not_found"
  | "rate_limited"
  | "fetch_failed"
  | "parse_failed"
  | "nothing_visible";

/** The bits of an asset a source needs. It never sees the text or the tenant's other data. */
export interface AssetRef {
  id: string;
  url: string;
  platform: Platform;
  kind: Kind;
  published_at: string;
}

export type SourceResult =
  | { ok: true; captured_at: string; metrics: Metrics }
  | { ok: false; reason: NotAvailableReason; detail?: string };

/**
 * What the Unipile source needs, resolved by the collector from the tenant's own saved connection (the key decrypted in
 * memory for this run only). All null when the tenant hasn't connected one or it can't be read.
 */
export interface UnipileAccess {
  dsn: string | null;
  apiKey: string | null;
  accountId: string | null;
}

export interface SourceContext {
  fetch: typeof fetch;
  /** Only set for sources that need a connection. Never logged. */
  unipile?: UnipileAccess;
  /** Reads robots.txt once per host per run; shared by every asset in the run. */
  robots: RobotsGate;
  now: () => Date;
}

export interface RobotsGate {
  /**
   * Whether we may fetch this URL. A robots.txt that says 404 means anything goes, one that forbids the path says
   * "disallowed", and one we couldn't read at all (a server error, a timeout) says "unreachable" and we leave the page alone this run.
   */
  check(url: URL): Promise<"allowed" | "disallowed" | "unreachable">;
}

export interface MetricSource {
  /** Stable id, stored in `metric_snapshots.source`. */
  id: string;
  label: string;
  /** Wins over lower numbers when two sources report the same metric for one asset. */
  priority: number;
  covers: readonly Platform[];
  /** False for documented stubs: they are listed, but never called. */
  implemented: boolean;
  /** What this source would add that the public page can't. For the "connect a source" message. */
  unlocks: readonly string[];
  fetch(asset: AssetRef, ctx: SourceContext): Promise<SourceResult>;
}

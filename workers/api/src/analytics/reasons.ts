import type { NotAvailableReason } from "./types.ts";

/** Plain words for each reason a source couldn't read an asset. The screen and the API both use these. */
export const REASON_TEXT: Record<NotAvailableReason, string> = {
  not_implemented: "That source isn't built yet.",
  not_connected: "Connect this platform to see the numbers.",
  no_public_numbers: "This platform doesn't show its numbers to the public.",
  blocked_by_robots: "The site asks robots not to read this page, so we left it alone.",
  blocked_by_platform: "The platform wouldn't show us this page without logging in.",
  not_found: "The link doesn't seem to work any more.",
  rate_limited: "The platform asked us to slow down. We'll try again later.",
  fetch_failed: "We couldn't reach the page. We'll try again later.",
  parse_failed: "We reached the page but couldn't find the numbers on it.",
  nothing_visible: "The page doesn't show any numbers to a visitor.",
};

/** Reasons that won't change within a week, so the collector looks again rarely. */
export const SETTLED_REASONS: ReadonlySet<NotAvailableReason> = new Set(["no_public_numbers", "blocked_by_robots", "blocked_by_platform", "nothing_visible", "not_implemented", "not_connected"]);

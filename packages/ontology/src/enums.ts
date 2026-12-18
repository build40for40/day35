import { z } from "zod";

// Every list here mirrors a table in docs/ontology.md. Change both together and bump CONTRACT_VERSION.
export const CONTRACT_VERSION = "0.4";

export const kind = z.enum(["episode", "short", "highlight_video", "carousel", "pdf", "email_digest", "post", "other"]);
// Shows, relationships and topics are a tenant's own lists (see tenant.ts). The contract only fixes their ids' shape.
export const slug = z.string().regex(/^[a-z][a-z0-9_]*$/, "must be a lowercase slug such as example_show");
export const language = z.enum(["en", "fr", "other"]);
export const platform = z.enum([
  "youtube",
  "spotify",
  "apple_podcasts",
  "linkedin",
  "newsletter",
  "website",
  "instagram",
  "tiktok",
  "x",
  "other",
]);
export const timeliness = z.enum(["evergreen", "timely", "unknown"]);
export const taggedBy = z.enum(["human", "agent"]);

export const segment = z.enum(["lp", "founder", "talent", "partner", "journalist_pr", "phd", "industry_head", "enthusiast"]);
export const currentOrPotential = z.enum(["current", "potential"]);
export const preferredChannel = z.enum(["email", "whatsapp", "pdf", "linkedin", "other"]);
export const consent = z.enum(["opted_in", "legitimate_interest", "opted_out", "unknown"]);
export const channelType = z.enum(["podcast", "newsletter", "youtube", "social"]);

export const partnerType = z.enum(["team_partner", "other_partner"]);
export const fundingStage = z.enum(["pre_seed", "seed", "series_a", "later"]);
export const founderStage = z.enum(["idea", "pre_seed", "seed", "series_a", "later"]);
export const lpType = z.enum(["angel", "operator_investor", "impact_investor", "exited_founder", "institution", "other"]);
export const technicalBackground = z.enum(["phd", "researcher", "engineer", "other"]);
export const talentSeniority = z.enum(["junior", "mid", "senior", "lead", "executive"]);
export const openToRoles = z.enum(["yes", "no", "unknown"]);
export const startupInterest = z.enum(["none", "curious", "spinout"]);
export const industrySeniority = z.enum(["director", "vp", "c_level"]);
export const couldBe = z.enum(["customer", "partner", "guest"]);
export const engagement = z.enum(["subscriber", "listener", "event_attendee"]);

/** An agent tag below this confidence needs a human review. The 0.7 is a first guess, to be calibrated on hand-tagged examples. */
export const REVIEW_THRESHOLD = 0.7;

/**
 * The tests that say a tag is too broad. They are first guesses, to be calibrated on real extractions, like REVIEW_THRESHOLD.
 * A tag that fails two of the four is flagged and an agent proposes a split. A person approves every split.
 */
export const BROADNESS = {
  /** Reach: the tag is on more than this share of moments (or of assets with no moments)... */
  maxMomentShare: 0.15,
  /** ...or on more than this share of assets. */
  maxAssetShare: 0.5,
  /** Hesitation: more than this share of the tag's uses are below REVIEW_THRESHOLD. */
  maxHesitantShare: 1 / 3,
  /** Overrides: more than this share of the tag's uses were later removed by a person. */
  maxOverrideShare: 1 / 4,
  /** How many of the four tests (reach, mixed, hesitation, overrides) flag a tag. */
  testsToFlag: 2,
  /** A sub-tag needs this many items in this many assets, or it is too narrow to be worth having. */
  minSubtagItems: 5,
  minSubtagAssets: 2,
  /** A tag used fewer times than this in a quarter is a candidate to merge back. */
  minUsesToKeep: 3,
} as const;

import { z } from "zod";

// Every list here mirrors a table in docs/ontology.md. Change both together and bump CONTRACT_VERSION.
export const CONTRACT_VERSION = "0.2";

export const kind = z.enum(["episode", "short", "highlight_video", "carousel", "pdf", "email_digest", "post", "other"]);
// A tenant's own lists. The contract only fixes their shape (a lowercase slug); the values are data.
// These starter values are OVNI's. Pass a tenant's own lists to the validator with showIds and relationshipIds.
export const slug = z.string().regex(/^[a-z][a-z0-9_]*$/, "must be a lowercase slug such as fault_lines");
export const STARTER_SHOWS = ["fault_lines", "ovnis", "other"] as const;
export const STARTER_RELATIONSHIPS = ["portfolio_founder", "lp", "co_investor", "team", "none"] as const;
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

export const partnerType = z.enum(["ovni_partner", "other_partner"]);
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

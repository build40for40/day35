import { kind, platform, segment } from "@day35/ontology";
import { z } from "zod";

// A Play is one suggestion in the morning notification: why now, what to sweat, and who to tell where.
// See docs/plays.md for the thinking behind every field.

/** The ladder. The morning run sends the highest rung it can fill, so the notification is never empty. */
export const rung = z.enum(["timely", "fresh", "evergreen", "caught_up"]);

/** What made this worth doing today. */
export const triggerKind = z.enum(["occasion", "news", "gap", "evergreen", "reconnect", "none"]);

/** The reach dial: one person, a group, the newsletter, or everyone. */
export const reach = z.enum(["one_to_one", "group", "newsletter", "public"]);
export const channel = z.enum(["whatsapp", "email", "call", "linkedin", "newsletter", "other"]);

export const playStatus = z.enum(["open", "done", "skipped"]);
export const actionStatus = z.enum(["open", "done", "skipped"]);
export const outcome = z.enum(["replied", "no_reply"]);
export const skipReason = z.enum(["posted_recently", "wrong_tone", "not_relevant", "no_time", "other"]);

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");
const text = (max: number) => z.string().trim().min(1).max(max);

export const trigger = z.object({
  kind: triggerKind,
  label: text(200),
  url: z.url().nullable().default(null),
  date: isoDate.nullable().default(null),
});

export const clip = z.object({
  start_ms: z.int().nonnegative(),
  end_ms: z.int().positive(),
  quote: text(1000),
});

/** A copy of the bits of the store's Asset the page needs, so a Play still reads well if the asset changes. */
export const playAsset = z.object({
  id: text(200),
  title: text(300),
  kind: kind,
  platform: platform,
  url: z.url(),
  published_at: z.string().nullable().default(null),
  image_url: z.url().nullable().default(null),
  clip: clip.nullable().default(null),
  /** Why this asset, in numbers where possible ("4x your usual engagement"). */
  evidence: z.string().max(300).nullable().default(null),
});

export const newAction = z.object({
  reach,
  channel,
  /** Who it goes to, as Arnaud would say it: "Sophie (LP)" or "LP WhatsApp group". */
  audience_label: text(120),
  audience_member_id: z.string().max(200).nullable().default(null),
  segment: segment.nullable().default(null),
  audience_size: z.int().nonnegative().nullable().default(null),
  /** Why this person or group, for example "invests in European seed, last contact 7 weeks ago". */
  why: z.string().max(300).nullable().default(null),
  /** A ready-to-send message, or talking points for a call. */
  draft: text(3000),
  /** For a follow-up step, the index of the action it follows in the same Play (a collab post after the reconnect). */
  follows: z.int().nonnegative().nullable().default(null),
});

export const newPlay = z.object({
  rung,
  /** The notification line. Short enough for a lock screen. */
  headline: text(90),
  why_now: text(600),
  trigger,
  asset: playAsset.nullable().default(null),
  actions: z.array(newAction).max(8).default([]),
});

export const newRun = z
  .object({
    /** The London date the run is for. Defaults to today. */
    run_date: isoDate.optional(),
    plays: z.array(newPlay).min(1).max(3),
  })
  .superRefine((run, ctx) => {
    run.plays.forEach((play, p) => {
      if (play.rung !== "caught_up" && !play.asset) {
        ctx.addIssue({ code: "custom", path: ["plays", p, "asset"], message: "only a caught_up play can have no asset" });
      }
      play.actions.forEach((action, a) => {
        if (action.follows !== null && action.follows >= a) {
          ctx.addIssue({ code: "custom", path: ["plays", p, "actions", a, "follows"], message: "must point at an earlier action" });
        }
      });
    });
  });

export const actionUpdate = z.object({
  status: actionStatus,
  outcome: outcome.nullable().default(null),
});

export const playUpdate = z.discriminatedUnion("status", [
  z.object({ status: z.literal("done") }),
  z.object({ status: z.literal("open") }),
  z.object({ status: z.literal("skipped"), reason: skipReason, note: z.string().max(300).nullable().default(null) }),
]);

export type NewPlay = z.infer<typeof newPlay>;
export type NewRun = z.infer<typeof newRun>;
export type NewAction = z.infer<typeof newAction>;
export type ActionUpdate = z.infer<typeof actionUpdate>;
export type PlayUpdate = z.infer<typeof playUpdate>;

export type PlayAction = Omit<NewAction, "follows"> & {
  id: string;
  /** The id of the action this one follows, resolved from the index at save time. */
  follows: string | null;
  status: z.infer<typeof actionStatus>;
  outcome: z.infer<typeof outcome> | null;
  updated_at: string;
};

export type Play = Omit<NewPlay, "actions"> & {
  id: string;
  tenant_id: string;
  run_date: string;
  rank: number;
  status: z.infer<typeof playStatus>;
  skip_reason: z.infer<typeof skipReason> | null;
  skip_note: string | null;
  actions: PlayAction[];
  created_at: string;
  updated_at: string;
};

/** A recurring date worth sweating content for: Demo Day, Slush, the fund's birthday. */
export type Occasion = {
  id: string;
  tenant_id: string;
  name: string;
  /** The next date it happens, as YYYY-MM-DD. */
  next_date: string;
  /** How many days before it the morning run should start suggesting plays. */
  lead_days: number;
  topics: string[];
  /** Asset ids from past occurrences: last year's photos, the bench post. */
  asset_ids: string[];
  /** Audience member ids linked to past occurrences: who was there with you. */
  audience_member_ids: string[];
  notes: string | null;
};

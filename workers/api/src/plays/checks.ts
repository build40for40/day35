import { LINK, type NewRun } from "./schema.ts";

// The host's feedback, turned into checks a saved run must pass. The schema refuses what can't be shown at all;
// these catch what can be shown but reads badly. Each rule is a lesson from a morning, kept so it never comes back.
// The judged half (would a founder find this annoying?) lives in skills/morning-plays/evals/.

export type Check = {
  /** Index of the play in the run, and of the action when it's about one. */
  play: number;
  action?: number;
  rule: Rule;
  /** `fix` breaks a lesson the host already taught. `consider` is usually wrong, sometimes right. */
  level: "fix" | "consider";
  message: string;
};

export type Rule = "count_not_names" | "ask_before_post" | "ask_without_link" | "untagged_remix" | "cover_without_sources" | "long_why_now";

/** Counting instead of naming: "your three 2026 bets" reads like the only three. */
const COUNTING = /\b(?:your|our|the)\s+(?:two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\s+(?:\d{4}\s+)?(?:bets|posts|investments|companies|founders|episodes|deals|guests)\b/i;

/** A draft asking people to engage with a post, in English or French. */
const ENGAGEMENT = /\b(?:reshare|re-share|repost|share it|comment|like it|a like|un like|un commentaire|partag|repartag|relay)/i;

/** The rough length of two sentences. Past this, why_now is an essay nobody opens. */
const WHY_NOW_MAX = 280;

export function checkRun(run: NewRun): Check[] {
  const checks: Check[] = [];
  run.plays.forEach((play, p) => {
    const add = (check: Omit<Check, "play">) => checks.push({ play: p, ...check });

    for (const [field, value] of [["headline", play.headline], ["cover", play.cover?.title ?? ""]] as const) {
      const counted = value.match(COUNTING)?.[0];
      if (counted) add({ rule: "count_not_names", level: "fix", message: `The ${field} says "${counted}". Name them instead, so it doesn't sound like the only ones.` });
    }

    if (play.why_now.length > WHY_NOW_MAX) {
      add({ rule: "long_why_now", level: "consider", message: `why_now is ${play.why_now.length} characters. It's the hidden reasoning: two sentences.` });
    }

    if (play.cover && play.made_from.length === 0) {
      add({ rule: "cover_without_sources", level: "consider", message: "A remix should list the posts it's made from in made_from, so the card can say so." });
    }

    const isPublic = (i: number | null) => i !== null && play.actions[i]?.reach === "public";
    const hasPublic = play.actions.some((a) => a.reach === "public");

    play.actions.forEach((action, a) => {
      if (action.reach === "public" && (play.cover || play.made_from.length > 1) && action.mentions.length === 0) {
        add({ action: a, rule: "untagged_remix", level: "consider", message: "A post made from other people's news should tag them in `mentions`, so they reshare it." });
      }
      if (!hasPublic || action.reach === "public" || action.reach === "newsletter" || !ENGAGEMENT.test(action.draft)) return;
      if (!isPublic(action.follows)) {
        add({ action: a, rule: "ask_before_post", level: "fix", message: `Asking ${action.audience_label} to engage before the post is live. Make it follow the public post.` });
      } else if (!action.draft.includes(LINK)) {
        add({ action: a, rule: "ask_without_link", level: "fix", message: `Asking ${action.audience_label} to engage with no link. Put ${LINK} where the post's link goes.` });
      }
    });
  });
  return checks;
}

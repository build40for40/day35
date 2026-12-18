import type { Occasion, NewRun } from "./schema.ts";
import { MemoryPlayStore } from "./store.ts";
import { addDays, londonDate } from "./time.ts";

// Obviously fake demo data, so the Play page has something to show before the real store exists.
// Every person, number and link here is made up. Dates move with today, so the demo always looks timely.

export const DEMO_TENANT = "demo";

const bench = {
  id: "demo:linkedin:bench",
  title: "Sleeping on a bench in SF while raising Fund I",
  kind: "post",
  platform: "linkedin",
  url: "https://example.com/demo/bench-post",
  published_at: "2021-03-14T08:00:00Z",
  image_url: null,
  clip: null,
  evidence: "Your best post ever, about 4x your usual reactions (demo numbers)",
} as const;

const interview = {
  id: "demo:youtube:ep-12",
  title: "Fault Lines #12: Ada Example on why compute is the new oil",
  kind: "episode",
  platform: "youtube",
  url: "https://example.com/demo/fault-lines-12",
  published_at: "2024-09-02T07:00:00Z",
  image_url: null,
  clip: {
    start_ms: 1_934_000,
    end_ms: 1_978_000,
    quote:
      "In two years the fight won't be about models, it'll be about who owns the power stations. Nobody believes me yet.",
  },
  evidence: "Said two years before today's headline, and the episode only got 1,200 views (demo numbers)",
} as const;

// Built per call, not at module load: a Worker's clock reads 1970 until a request arrives.
const slushPhoto = (today: string) => ({
  id: "demo:instagram:slush-photo",
  title: "Slush last year, freezing outside Hall 1 with Sophie",
  kind: "post",
  platform: "instagram",
  url: "https://example.com/demo/slush-photo",
  published_at: addDays(today, -380) + "T15:00:00Z",
  image_url: null,
  clip: null,
  evidence: "You were there together and she's tagged in it",
}) as const;

export function demoRun(today: string): NewRun {
  return {
    run_date: today,
    plays: [
      {
        rung: "timely",
        headline: "Demo Day is in 6 days. Time for the bench photo again",
        why_now:
          "Demo Day is next week and every founder in the batch is about to start raising. Your bench post is the most founder-friendly thing you've ever published.",
        trigger: { kind: "occasion", label: "Demo Day", url: null, date: addDays(today, 6) },
        asset: bench,
        actions: [
          {
            reach: "public",
            channel: "linkedin",
            audience_label: "Your LinkedIn",
            audience_member_id: null,
            segment: null,
            audience_size: null,
            why: "Same photo, new caption. Last posted 11 months ago, so it's off cooldown.",
            draft:
              "Five years ago I was asleep on this bench in SF, between two pitch meetings, raising my first fund.\n\nTo every European founder heading into Demo Day next week: I've been exactly where you are. My DMs are open.",
            follows: null,
          },
          {
            reach: "group",
            channel: "whatsapp",
            audience_label: "LP WhatsApp group",
            audience_member_id: null,
            segment: "lp",
            audience_size: 50,
            why: "Last message to the group was 3 weeks ago.",
            draft:
              "Demo Day is next week, so I'm reposting an old favourite. A like or a comment in the first hour helps a lot: https://example.com/demo/bench-post",
            follows: null,
          },
          {
            reach: "one_to_one",
            channel: "whatsapp",
            audience_label: "Tom Placeholder (founder)",
            audience_member_id: "demo:member:tom",
            segment: "founder",
            audience_size: 1,
            why: "Portfolio founder, raising now, and he comments on everything you post.",
            draft: "Reposting the bench photo for Demo Day week. Would love an early comment from someone who's lived it 😄",
            follows: null,
          },
        ],
      },
      {
        rung: "timely",
        headline: "The world caught up with Ada's clip from Fault Lines #12",
        why_now:
          "Today's headline is about AI labs buying power stations. Ada called it on your show two years ago, 32 minutes in.",
        trigger: { kind: "news", label: "AI labs are buying power stations", url: "https://example.com/demo/news", date: today },
        asset: interview,
        actions: [
          {
            reach: "public",
            channel: "linkedin",
            audience_label: "Your LinkedIn",
            audience_member_id: null,
            segment: null,
            audience_size: null,
            why: "Cut the 44 seconds as a short and post it with the headline.",
            draft:
              "Two years ago on Fault Lines, Ada Example said the AI race would end up being about power stations. Today it is. 44 seconds that aged very well 👇",
            follows: null,
          },
          {
            reach: "one_to_one",
            channel: "email",
            audience_label: "Claire Sample (LP)",
            audience_member_id: "demo:member:claire",
            segment: "lp",
            audience_size: 1,
            why: "Invests in energy infrastructure, last contact 9 weeks ago, prefers email.",
            draft:
              "Hi Claire,\n\nSaw today's news and thought of you. We had Ada Example on Fault Lines two years ago predicting exactly this, the clip is 44 seconds: https://example.com/demo/fault-lines-12\n\nWould love your take, and a coffee soon?",
            follows: null,
          },
        ],
      },
      {
        rung: "timely",
        headline: "Slush is in 2 weeks. Sophie was there with you last year",
        why_now: "Slush is coming up and you've got a photo of the two of you from last year. Good excuse to say hello.",
        trigger: { kind: "reconnect", label: "Slush", url: null, date: addDays(today, 14) },
        asset: slushPhoto(today),
        actions: [
          {
            reach: "one_to_one",
            channel: "whatsapp",
            audience_label: "Sophie Example (LP)",
            audience_member_id: "demo:member:sophie",
            segment: "lp",
            audience_size: 1,
            why: "LP, European seed, last contact 7 weeks ago.",
            draft: "Found this from last year 🥶 Are you going again? Would be great to catch up there.",
            follows: null,
          },
          {
            reach: "public",
            channel: "linkedin",
            audience_label: "Collab post with Sophie",
            audience_member_id: "demo:member:sophie",
            segment: "lp",
            audience_size: null,
            why: "Only if she says yes to Slush. Both your networks see it.",
            draft:
              "One year on from freezing outside Hall 1 together. Back at Slush in two weeks, come and find us if you're building in Europe.",
            follows: 0,
          },
        ],
      },
    ],
  };
}

export function demoYesterday(today: string): NewRun {
  return {
    run_date: addDays(today, -1),
    plays: [
      {
        rung: "fresh",
        headline: "Quiet day. OVNIs #31 isn't on LinkedIn yet",
        why_now: "Nothing timely today. Your newest episode came out on Tuesday and hasn't been posted anywhere but YouTube.",
        trigger: { kind: "gap", label: "Not on LinkedIn or Spotify yet", url: null, date: null },
        asset: {
          id: "demo:youtube:ovnis-31",
          title: "OVNIs #31 : construire en Europe sans lever 100 M€",
          kind: "episode",
          platform: "youtube",
          url: "https://example.com/demo/ovnis-31",
          published_at: addDays(today, -3) + "T07:00:00Z",
          image_url: null,
          clip: null,
          evidence: null,
        },
        actions: [
          {
            reach: "public",
            channel: "linkedin",
            audience_label: "Your LinkedIn",
            audience_member_id: null,
            segment: null,
            audience_size: null,
            why: null,
            draft: "Nouvel épisode d'OVNIs : peut-on construire une boîte européenne sans lever 100 M€ ? Spoiler, oui.",
            follows: null,
          },
        ],
      },
    ],
  };
}

export function demoOccasions(today: string): Occasion[] {
  return [
    {
      id: "demo:occasion:demo-day",
      tenant_id: DEMO_TENANT,
      name: "Demo Day",
      next_date: addDays(today, 6),
      lead_days: 10,
      topics: ["fundraising", "founder empathy"],
      asset_ids: [bench.id],
      audience_member_ids: [],
      notes: "Happens twice a year. The bench photo every time, with a fresh caption.",
    },
    {
      id: "demo:occasion:slush",
      tenant_id: DEMO_TENANT,
      name: "Slush",
      next_date: addDays(today, 14),
      lead_days: 21,
      topics: ["european tech", "events"],
      asset_ids: [slushPhoto(today).id],
      audience_member_ids: ["demo:member:sophie"],
      notes: null,
    },
    {
      id: "demo:occasion:fund-birthday",
      tenant_id: DEMO_TENANT,
      name: "Fund I birthday",
      next_date: addDays(today, 90),
      lead_days: 7,
      topics: ["fundraising"],
      asset_ids: [bench.id],
      audience_member_ids: [],
      notes: null,
    },
  ];
}

/** A store seeded with demo data for today, plus a done play from yesterday so the page has history. */
export async function demoStore(now = new Date()): Promise<MemoryPlayStore> {
  const today = londonDate(now);
  const store = new MemoryPlayStore({ occasions: demoOccasions(today) });
  const [yesterday] = await store.saveRun(DEMO_TENANT, demoYesterday(today), now);
  await store.updateAction(DEMO_TENANT, yesterday!.id, yesterday!.actions[0]!.id, { status: "done", outcome: null }, now);
  await store.saveRun(DEMO_TENANT, demoRun(today), now);
  return store;
}

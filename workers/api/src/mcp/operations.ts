import { z } from "zod";
import { analyticsQuery, getAssetAnalytics, listAnalytics } from "../analytics/index.ts";
import { forTenant } from "../db/index.ts";
import { newRun, skipReason } from "../plays/schema.ts";
import type { PlaysEnv } from "../plays/routes.ts";
import { audienceQuery, contentQuery, createSearch, type SearchServices } from "../search/index.ts";
import {
  contactLog,
  GAP_TYPES,
  gapQuery,
  getAsset,
  getAudienceMember,
  listGaps,
  logContact,
  related,
  relatedQuery,
  StoreError,
  tagUpdate,
  updateTags,
} from "../store/index.ts";
import type { Workos } from "../auth/workos.ts";
import { memberOperations } from "./members.ts";
import { noonPostOperations } from "./noon-post.ts";
import { onboardingOperations } from "./onboarding.ts";
import { callPlays } from "./plays.ts";

export interface McpContext {
  env: PlaysEnv & Pick<Env, "INGEST" | "LOADER">;
  tenantId: string;
  /** The MCP request itself, so the plays tools can forward its credentials. */
  request: Request;
  /** Null while `VOYAGE_API_KEY` is missing: the search tools then answer with an error. */
  search: SearchServices | null;
  /** The WorkOS user behind an OAuth grant, for the owner-only member operations. Absent for API keys. */
  userId?: string;
  workos?: Workos | null;
}

export interface Operation {
  title: string;
  description: string;
  /** Set on reads only: they are also tools of their own, so a lookup never needs approval. Writes go through `execute`. */
  tool?: string;
  schema: z.ZodObject;
  run: (input: never) => Promise<unknown>;
}

export const op = <S extends z.ZodObject>(definition: Omit<Operation, "schema" | "run"> & { schema: S; run: (input: z.infer<S>) => Promise<unknown> }): Operation =>
  definition as Operation;

const id = z.string().trim().min(1).max(200);
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");

const found = <T>(value: T | null, message: string): T => {
  if (value === null) throw new StoreError(404, message);
  return value;
};

export interface Operations {
  topicList: string;
  ops: Record<string, Operation>;
}

/** Every operation one tenant's MCP request can run, keyed by its `day35.*` name. */
export async function operations(ctx: McpContext): Promise<Operations> {
  const db = forTenant(ctx.env.DB, ctx.tenantId);
  const topics = await db.all<{ id: string; label_en: string }>("SELECT id, label_en FROM topics WHERE tenant_id = ?1 AND status = 'active' ORDER BY id");
  const topicList = topics.length > 0 ? topics.map((t) => `${t.id} (${t.label_en})`).join(", ") : "none yet";
  const search = ctx.search ? createSearch({ db: ctx.env.DB, ...ctx.search }) : null;
  const searching = () => {
    if (!search) throw new StoreError(503, "Search isn't switched on yet: the API has no VOYAGE_API_KEY");
    return search;
  };
  const plays = (method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown) => callPlays(ctx.env, ctx.request, ctx.tenantId, method, path, body);

  const contentFilters = contentQuery.shape.filters.unwrap();
  const contentInput =
    topics.length > 0
      ? contentQuery.extend({ filters: contentFilters.extend({ topic: z.enum(topics.map((t) => t.id) as [string, ...string[]]).optional() }).optional() })
      : contentQuery;

  const ops: Record<string, Operation> = {
    searchContent: op({
      tool: "search_content",
      title: "Search content",
      description:
        "Find passages of the creator's content that fit a topic, a news hook or a question, in English or French. " +
        "Use it to find the old clip the news just proved right, or posts to match the creator's voice. " +
        "Returns the best passages with their summary, topics, where they sit (`location.label`, like 'at 12:30'), the work and every platform URL it's on.",
      schema: contentInput,
      run: (input) => searching().content(ctx.tenantId, input),
    }),
    findAmplifiers: op({
      tool: "find_amplifiers",
      title: "Find amplifiers",
      description:
        "Rank the people who should push a piece of content, with the reasons (topics they care about, segment, reach, mentions, when they were last contacted). " +
        "Give `asset_id` for a specific asset, or `query` or `topic_ids` for a theme. People who opted out never appear. " +
        `Topic ids: ${topicList}.`,
      schema: audienceQuery,
      run: (input) => searching().audience(ctx.tenantId, input),
    }),
    getAsset: op({
      tool: "get_asset",
      title: "Get asset",
      description:
        "One asset in full: its work and every other platform it's on, its parent and derivatives, topics, timed moments (with `clip_worthy`), people mentioned, metric history and tag history. " +
        "Use it before quoting a clip or citing numbers.",
      schema: z.object({ asset_id: id }),
      run: async ({ asset_id }) => found(await getAsset(db, asset_id), `No asset ${asset_id}`),
    }),
    getAnalytics: op({
      tool: "get_analytics",
      title: "Get analytics",
      description:
        "Headline numbers for the creator's assets as of now: each asset's headline metrics for its kind (an episode's views and completion, an email's open and click rate), " +
        "the change since the previous snapshot, a small series for a sparkline, where the numbers came from and when they were updated. " +
        "An asset we couldn't read says why (`status.reason_text`) and its numbers are null, never zero: don't guess them. " +
        "Filter by show, kind or platform, sort by a metric or by `change`. Give `asset_id` for one asset's full history. Use it to find what's rising, what's flat and what has no numbers yet.",
      schema: analyticsQuery.extend({ asset_id: id.optional().describe("One asset, with its full snapshot history") }),
      run: async ({ asset_id, ...query }) =>
        asset_id ? found(await getAssetAnalytics(db, asset_id, query.points), `No asset ${asset_id}`) : listAnalytics(db, query),
    }),
    getAudienceMember: op({
      tool: "get_audience_member",
      title: "Get audience member",
      description:
        "One person: segment, role, organisation, languages, preferred channel, consent, owned channels and reach, topics, the assets they appear in and the last contacts logged. " +
        "Check `consent` before suggesting anyone: `opted_out` means never contact them.",
      schema: z.object({ audience_member_id: id }),
      run: async ({ audience_member_id }) => found(await getAudienceMember(db, audience_member_id), `No audience member ${audience_member_id}`),
    }),
    related: op({
      tool: "related",
      title: "Related work",
      description:
        "Works that share topics or people with an asset, a work or an audience member, best first, with what they share and every platform URL. " +
        "Use it to pair a clip with an older episode, or to find what a person would care about.",
      schema: relatedQuery,
      run: (input) => related(db, input),
    }),
    listGaps: op({
      tool: "list_gaps",
      title: "List gaps",
      description:
        "What's worth sweating today. `missing_platform`: works missing from a platform their show is usually on. " +
        "`missing_derivative`: source assets that would suit a short, carousel or other cut that doesn't exist yet. " +
        "`not_reposted`: top decile work nothing new has gone out for lately. `not_contacted`: people who can amplify but haven't been contacted lately. " +
        "Returns each list best first.",
      schema: gapQuery.extend({ types: z.array(z.enum(GAP_TYPES)).min(1).optional().describe("Which gaps to list. All four by default") }),
      run: (input) => listGaps(db, input),
    }),
    listOccasions: op({
      tool: "list_occasions",
      title: "List occasions",
      description:
        "Dates coming up that are worth sweating content for (Demo Day, a conference, the fund's birthday), with `lead_days`, " +
        "the assets that worked last time and the people who were there. An occasion is due when it's within its `lead_days`.",
      schema: z.object({
        within_days: z.number().int().min(1).max(366).default(30),
        from: isoDay.optional().describe("YYYY-MM-DD, default today in London"),
      }),
      run: ({ within_days, from }) => {
        const params = new URLSearchParams({ within_days: String(within_days) });
        if (from) params.set("from", from);
        return plays("GET", `/occasions?${params}`);
      },
    }),
    listPlays: op({
      tool: "list_plays",
      title: "List plays",
      description:
        "Plays already suggested. With `date`, that day's plays and its notification. With `asset_id`, every play that used the asset, " +
        "with its status and skip reason: use it for the cooldown before suggesting an asset again.",
      schema: z.object({ date: isoDay.optional().describe("YYYY-MM-DD, default today in London"), asset_id: id.optional() }),
      run: ({ date, asset_id }) => {
        const params = new URLSearchParams();
        if (asset_id) params.set("asset_id", asset_id);
        else if (date) params.set("date", date);
        return plays("GET", `/plays?${params}`);
      },
    }),
    updateTags: op({
      title: "Update tags",
      description:
        "Replace an asset's topics (at most three) and record the change in its tag history. " +
        "With `tagged_by: human` it's a person confirming or fixing the tags, which clears `needs_review`. " +
        "With `tagged_by: agent`, give each topic a confidence: anything below 0.7 is flagged for a person to review. " +
        `Topic ids: ${topicList}. Returns the updated asset.`,
      schema: z.object({ asset_id: id }).extend(tagUpdate.shape),
      run: async ({ asset_id, ...update }) => found(await updateTags(db, asset_id, update), `No asset ${asset_id}`),
    }),
    logContact: op({
      title: "Log contact",
      description:
        "Record that the creator contacted someone (after they say they sent the message, not before). " +
        "Moves `last_contacted_at` forward and keeps the channel and note in their contact log. Refused for anyone who opted out. Returns the person.",
      schema: z.object({ audience_member_id: id }).extend(contactLog.shape),
      run: async ({ audience_member_id, ...contact }) =>
        found(await logContact(db, audience_member_id, contact), `No audience member ${audience_member_id}`),
    }),
    savePlays: op({
      title: "Save plays",
      description:
        "Save the morning run: 1 to 3 plays, best first, each with why now, the asset (and clip) and drafted actions along the reach dial. " +
        "A remix (a carousel made from three posts) sets `cover` and `made_from`. A follow-up asking people to engage with a post follows it and puts `{link}` in its draft. " +
        "Rerunning a day replaces the plays nobody has touched. Returns the saved plays, the `notification` to finish with, and `checks`: " +
        "fix every check at level `fix` and save again before you finish.",
      schema: newRun,
      run: (input) => plays("POST", "/plays", input),
    }),
    skipPlay: op({
      title: "Skip play",
      description:
        "Skip a play when the creator says no, with the reason, so later runs learn from it: `posted_recently` means wait longer, " +
        "`wrong_tone` means change the angle, `not_relevant` means don't pair that hook and asset again. Returns the play.",
      schema: z.object({ play_id: id, reason: skipReason, note: z.string().max(300).optional() }),
      run: ({ play_id, reason, note }) => plays("PATCH", `/plays/${encodeURIComponent(play_id)}`, { status: "skipped", reason, note: note ?? null }),
    }),
    listNotes: op({
      tool: "list_notes",
      title: "List notes",
      description:
        "What the creator has told the brain about their plays (\"never ask founders to reshare before it's posted\", \"no French to the LPs\"), newest first. " +
        "Read these before picking anything each morning: they beat the playbook's defaults.",
      schema: z.object({}),
      run: () => plays("GET", "/plays/notes"),
    }),
    addNote: op({
      title: "Add note",
      description:
        "Remember something the creator said about their plays, so every later morning follows it. One lesson per note, in their words, " +
        "tidied only for filler. Add it when they correct a play, not for one-off chat. Returns the note.",
      schema: z.object({ body: z.string().trim().min(1).max(500), play_id: id.optional() }),
      run: ({ body, play_id }) => plays("POST", "/plays/notes", { body, play_id: play_id ?? null }),
    }),
    forgetNote: op({
      title: "Forget note",
      description: "Forget a note the creator no longer wants followed, or one a newer note replaces.",
      schema: z.object({ note_id: id }),
      run: ({ note_id }) => plays("DELETE", `/plays/notes/${encodeURIComponent(note_id)}`),
    }),
    ...noonPostOperations(),
    ...onboardingOperations(db, ctx.env.INGEST),
    ...memberOperations({ db, workos: ctx.workos ?? null, userId: ctx.userId }),
  };

  return { topicList, ops };
}

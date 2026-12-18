import { createMcpHandler, McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { analyticsQuery, getAssetAnalytics, listAnalytics } from "../analytics/index.ts";
import type { Workos } from "../auth/workos.ts";
import { forTenant } from "../db/index.ts";
import { MemberError } from "../members/members.ts";
import { newRun, skipReason } from "../plays/schema.ts";
import type { PlaysEnv } from "../plays/routes.ts";
import { audienceQuery, contentQuery, createSearch, SearchError, type SearchServices } from "../search/index.ts";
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
import { registerMembers } from "./members.ts";
import { registerOnboarding } from "./onboarding.ts";
import { callPlays, PlaysError } from "./plays.ts";
import { SIGNED_IN } from "./security.ts";

export interface McpContext {
  env: PlaysEnv & Pick<Env, "INGEST">;
  tenantId: string;
  /** The MCP request itself, so the plays tools can forward its credentials. */
  request: Request;
  /** Null while `VOYAGE_API_KEY` is missing: the search tools then answer with an error. */
  search: SearchServices | null;
  /** The WorkOS user behind an OAuth grant, for the owner-only member tools. Absent for API keys. */
  userId?: string;
  workos?: Workos | null;
}

const id = z.string().trim().min(1).max(200);
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");

const text = (value: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const failure = (message: string): CallToolResult => ({ isError: true, content: [{ type: "text", text: message }] });

/** Turns the errors the store, search and plays throw on bad input into a tool error the agent can read and fix. */
async function run(work: () => Promise<unknown>, notFound?: string): Promise<CallToolResult> {
  try {
    const result = await work();
    return result === null && notFound ? failure(notFound) : text(result);
  } catch (error) {
    if (error instanceof z.ZodError) return failure(`Invalid input: ${z.prettifyError(error)}`);
    if (error instanceof StoreError || error instanceof SearchError || error instanceof PlaysError || error instanceof MemberError) return failure(error.message);
    throw error;
  }
}

/** The tenant's active topics, so tool definitions can name them. */
async function topicsOf(ctx: McpContext): Promise<{ id: string; label_en: string }[]> {
  return forTenant(ctx.env.DB, ctx.tenantId).all<{ id: string; label_en: string }>(
    "SELECT id, label_en FROM topics WHERE tenant_id = ?1 AND status = 'active' ORDER BY id",
  );
}

/**
 * One MCP server for one request, scoped to the tenant the API key or OAuth token resolved to. Store tools call the store and
 * search code in process; plays tools call the plays routes in process.
 */
export async function buildServer(ctx: McpContext): Promise<McpServer> {
  const topics = await topicsOf(ctx);
  const topicList = topics.length > 0 ? topics.map((t) => `${t.id} (${t.label_en})`).join(", ") : "none yet";
  const db = forTenant(ctx.env.DB, ctx.tenantId);
  const search = ctx.search ? createSearch({ db: ctx.env.DB, ...ctx.search }) : null;
  const noSearch = () => failure("Search isn't switched on yet: the API has no VOYAGE_API_KEY");

  const server = new McpServer(
    { name: "day35-store", version: "0.1.0" },
    {
      instructions: [
        "The content brain of one creator: their published content (works, each on several platforms), the people who can amplify it, and the daily plays.",
        "Everything is scoped to the creator whose account or API key you connected with. Nothing here sends a message to anyone.",
        "If their space is new or they ask to set it up, call get_onboarding and follow its `next` steps.",
        `Their topics: ${topicList}.`,
      ].join(" "),
    },
  );

  const contentFilters = contentQuery.shape.filters.unwrap();
  const contentInput =
    topics.length > 0
      ? contentQuery.extend({ filters: contentFilters.extend({ topic: z.enum(topics.map((t) => t.id) as [string, ...string[]]).optional() }).optional() })
      : contentQuery;

  server.registerTool(
    "search_content",
    {
      _meta: SIGNED_IN,
      title: "Search content",
      description:
        "Find passages of the creator's content that fit a topic, a news hook or a question, in English or French. " +
        "Use it to find the old clip the news just proved right, or posts to match the creator's voice. " +
        "Returns the best passages with their summary, topics, where they sit (`location.label`, like 'at 12:30'), the work and every platform URL it's on.",
      inputSchema: contentInput,
      annotations: { readOnlyHint: true },
    },
    (input) => (search ? run(() => search.content(ctx.tenantId, input)) : Promise.resolve(noSearch())),
  );

  server.registerTool(
    "find_amplifiers",
    {
      _meta: SIGNED_IN,
      title: "Find amplifiers",
      description:
        "Rank the people who should push a piece of content, with the reasons (topics they care about, segment, reach, mentions, when they were last contacted). " +
        "Give `asset_id` for a specific asset, or `query` or `topic_ids` for a theme. People who opted out never appear. " +
        `Topic ids: ${topicList}.`,
      inputSchema: audienceQuery,
      annotations: { readOnlyHint: true },
    },
    (input) => (search ? run(() => search.audience(ctx.tenantId, input)) : Promise.resolve(noSearch())),
  );

  server.registerTool(
    "get_asset",
    {
      _meta: SIGNED_IN,
      title: "Get asset",
      description:
        "One asset in full: its work and every other platform it's on, its parent and derivatives, topics, timed moments (with `clip_worthy`), people mentioned, metric history and tag history. " +
        "Use it before quoting a clip or citing numbers.",
      inputSchema: z.object({ asset_id: id }),
      annotations: { readOnlyHint: true },
    },
    ({ asset_id }) => run(() => getAsset(db, asset_id), `No asset ${asset_id}`),
  );

  server.registerTool(
    "get_analytics",
    {
      _meta: SIGNED_IN,
      title: "Get analytics",
      description:
        "Headline numbers for the creator's assets as of now: each asset's headline metrics for its kind (an episode's views and completion, an email's open and click rate), " +
        "the change since the previous snapshot, a small series for a sparkline, where the numbers came from and when they were updated. " +
        "An asset we couldn't read says why (`status.reason_text`) and its numbers are null, never zero: don't guess them. " +
        "Filter by show, kind or platform, sort by a metric or by `change`. Give `asset_id` for one asset's full history. Use it to find what's rising, what's flat and what has no numbers yet.",
      inputSchema: analyticsQuery.extend({ asset_id: id.optional().describe("One asset, with its full snapshot history") }),
      annotations: { readOnlyHint: true },
    },
    ({ asset_id, ...query }) =>
      run(() => (asset_id ? getAssetAnalytics(db, asset_id, query.points) : listAnalytics(db, query)), asset_id ? `No asset ${asset_id}` : undefined),
  );

  server.registerTool(
    "get_audience_member",
    {
      _meta: SIGNED_IN,
      title: "Get audience member",
      description:
        "One person: segment, role, organisation, languages, preferred channel, consent, owned channels and reach, topics, the assets they appear in and the last contacts logged. " +
        "Check `consent` before suggesting anyone: `opted_out` means never contact them.",
      inputSchema: z.object({ audience_member_id: id }),
      annotations: { readOnlyHint: true },
    },
    ({ audience_member_id }) => run(() => getAudienceMember(db, audience_member_id), `No audience member ${audience_member_id}`),
  );

  server.registerTool(
    "related",
    {
      _meta: SIGNED_IN,
      title: "Related work",
      description:
        "Works that share topics or people with an asset, a work or an audience member, best first, with what they share and every platform URL. " +
        "Use it to pair a clip with an older episode, or to find what a person would care about.",
      inputSchema: relatedQuery,
      annotations: { readOnlyHint: true },
    },
    (input) => run(() => related(db, input)),
  );

  server.registerTool(
    "list_gaps",
    {
      _meta: SIGNED_IN,
      title: "List gaps",
      description:
        "What's worth sweating today. `missing_platform`: works missing from a platform their show is usually on. " +
        "`missing_derivative`: source assets that would suit a short, carousel or other cut that doesn't exist yet. " +
        "`not_reposted`: top decile work nothing new has gone out for lately. `not_contacted`: people who can amplify but haven't been contacted lately. " +
        "Returns each list best first.",
      inputSchema: gapQuery.extend({ types: z.array(z.enum(GAP_TYPES)).min(1).optional().describe("Which gaps to list. All four by default") }),
      annotations: { readOnlyHint: true },
    },
    (input) => run(() => listGaps(db, input)),
  );

  server.registerTool(
    "update_tags",
    {
      _meta: SIGNED_IN,
      title: "Update tags",
      description:
        "Replace an asset's topics (at most three) and record the change in its tag history. " +
        "With `tagged_by: human` it's a person confirming or fixing the tags, which clears `needs_review`. " +
        "With `tagged_by: agent`, give each topic a confidence: anything below 0.7 is flagged for a person to review. " +
        `Topic ids: ${topicList}. Returns the updated asset.`,
      inputSchema: z.object({ asset_id: id }).extend(tagUpdate.shape),
    },
    ({ asset_id, ...update }) => run(() => updateTags(db, asset_id, update), `No asset ${asset_id}`),
  );

  server.registerTool(
    "log_contact",
    {
      _meta: SIGNED_IN,
      title: "Log contact",
      description:
        "Record that the creator contacted someone (after they say they sent the message, not before). " +
        "Moves `last_contacted_at` forward and keeps the channel and note in their contact log. Refused for anyone who opted out. Returns the person.",
      inputSchema: z.object({ audience_member_id: id }).extend(contactLog.shape),
    },
    ({ audience_member_id, ...contact }) => run(() => logContact(db, audience_member_id, contact), `No audience member ${audience_member_id}`),
  );

  server.registerTool(
    "list_occasions",
    {
      _meta: SIGNED_IN,
      title: "List occasions",
      description:
        "Dates coming up that are worth sweating content for (Demo Day, a conference, the fund's birthday), with `lead_days`, " +
        "the assets that worked last time and the people who were there. An occasion is due when it's within its `lead_days`.",
      inputSchema: z.object({
        within_days: z.number().int().min(1).max(366).default(30),
        from: isoDay.optional().describe("YYYY-MM-DD, default today in London"),
      }),
      annotations: { readOnlyHint: true },
    },
    ({ within_days, from }) => {
      const params = new URLSearchParams({ within_days: String(within_days) });
      if (from) params.set("from", from);
      return run(() => callPlays(ctx.env, ctx.request, ctx.tenantId, "GET", `/occasions?${params}`));
    },
  );

  server.registerTool(
    "list_plays",
    {
      _meta: SIGNED_IN,
      title: "List plays",
      description:
        "Plays already suggested. With `date`, that day's plays and its notification. With `asset_id`, every play that used the asset, " +
        "with its status and skip reason: use it for the cooldown before suggesting an asset again.",
      inputSchema: z.object({ date: isoDay.optional().describe("YYYY-MM-DD, default today in London"), asset_id: id.optional() }),
      annotations: { readOnlyHint: true },
    },
    ({ date, asset_id }) => {
      const params = new URLSearchParams();
      if (asset_id) params.set("asset_id", asset_id);
      else if (date) params.set("date", date);
      return run(() => callPlays(ctx.env, ctx.request, ctx.tenantId, "GET", `/plays?${params}`));
    },
  );

  server.registerTool(
    "save_plays",
    {
      _meta: SIGNED_IN,
      title: "Save plays",
      description:
        "Save the morning run: 1 to 3 plays, best first, each with why now, the asset (and clip) and drafted actions along the reach dial. " +
        "A remix (a carousel made from three posts) sets `cover` and `made_from`. A follow-up asking people to engage with a post follows it and puts `{link}` in its draft. " +
        "Rerunning a day replaces the plays nobody has touched. Returns the saved plays, the `notification` to finish with, and `checks`: " +
        "fix every check at level `fix` and save again before you finish.",
      inputSchema: newRun,
    },
    (run_) => run(() => callPlays(ctx.env, ctx.request, ctx.tenantId, "POST", "/plays", run_)),
  );

  server.registerTool(
    "skip_play",
    {
      _meta: SIGNED_IN,
      title: "Skip play",
      description:
        "Skip a play when the creator says no, with the reason, so later runs learn from it: `posted_recently` means wait longer, " +
        "`wrong_tone` means change the angle, `not_relevant` means don't pair that hook and asset again. Returns the play.",
      inputSchema: z.object({ play_id: id, reason: skipReason, note: z.string().max(300).optional() }),
    },
    ({ play_id, reason, note }) =>
      run(() => callPlays(ctx.env, ctx.request, ctx.tenantId, "PATCH", `/plays/${encodeURIComponent(play_id)}`, { status: "skipped", reason, note: note ?? null })),
  );

  server.registerTool(
    "list_notes",
    {
      _meta: SIGNED_IN,
      title: "List notes",
      description:
        "What the creator has told the brain about their plays (\"never ask founders to reshare before it's posted\", \"no French to the LPs\"), newest first. " +
        "Read these before picking anything each morning: they beat the playbook's defaults.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    () => run(() => callPlays(ctx.env, ctx.request, ctx.tenantId, "GET", "/plays/notes")),
  );

  server.registerTool(
    "add_note",
    {
      _meta: SIGNED_IN,
      title: "Add note",
      description:
        "Remember something the creator said about their plays, so every later morning follows it. One lesson per note, in their words, " +
        "tidied only for filler. Add it when they correct a play, not for one-off chat. Returns the note.",
      inputSchema: z.object({ body: z.string().min(1).max(500), play_id: id.optional().describe("The play it was about, if any") }),
    },
    ({ body, play_id }) => run(() => callPlays(ctx.env, ctx.request, ctx.tenantId, "POST", "/plays/notes", { body, play_id: play_id ?? null })),
  );

  server.registerTool(
    "forget_note",
    {
      _meta: SIGNED_IN,
      title: "Forget note",
      description: "Forget a note the creator no longer wants followed, or one a newer note replaces.",
      inputSchema: z.object({ note_id: id }),
      annotations: { destructiveHint: true },
    },
    ({ note_id }) => run(() => callPlays(ctx.env, ctx.request, ctx.tenantId, "DELETE", `/plays/notes/${encodeURIComponent(note_id)}`), `No note ${note_id}`),
  );

  registerOnboarding(server, db, ctx.env.INGEST, run);
  registerMembers(server, { db, workos: ctx.workos ?? null, userId: ctx.userId }, run);

  return server;
}

/**
 * Serves `/mcp` over Streamable HTTP, statelessly: every request builds a fresh server for the caller's tenant,
 * so nothing lives between requests and no Durable Object is needed.
 */
export function handleMcp(ctx: McpContext): Promise<Response> {
  return createMcpHandler(() => buildServer(ctx)).fetch(ctx.request);
}

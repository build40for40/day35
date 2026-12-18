import { z } from "zod";
import { requireTenant, type AuthEnv } from "../auth/index.ts";
import { readCookie, SESSION_COOKIE } from "../auth/session.ts";
import { D1PlayStore } from "./d1-store.ts";
import { DEMO_TENANT, demoStore } from "./fixtures.ts";
import { actionUpdate, newRun, playUpdate, type Play } from "./schema.ts";
import type { PlayStore } from "./store.ts";
import { londonDate } from "./time.ts";

export type PlaysEnv = AuthEnv & {
  /** Bearer token that saves to the demo tenant, for running the playbook by hand. Unset means only real tenants can save. */
  PLAYS_TOKEN?: string;
};

// The demo tenant runs on fake data: one in-memory store per isolate, reseeded when the London date changes.
let cached: { date: string; store: Promise<PlayStore> } | null = null;
function demo(): Promise<PlayStore> {
  const today = londonDate();
  if (cached?.date !== today) cached = { date: today, store: demoStore() };
  return cached.store;
}

type Caller = { tenant: string; canSave: boolean; store: PlayStore };

/**
 * Who's asking. An API key or a session cookie is a real tenant, with its plays in D1.
 * `PLAYS_TOKEN` saves to the demo, and anyone else reads and ticks the demo, so the public Play page still shows something.
 */
async function callerFor(request: Request, env: PlaysEnv): Promise<Caller | Response> {
  const authorization = request.headers.get("Authorization");
  if (env.PLAYS_TOKEN && authorization === `Bearer ${env.PLAYS_TOKEN}`) return { tenant: DEMO_TENANT, canSave: true, store: await demo() };
  if (authorization || readCookie(request, SESSION_COOKIE)) {
    const auth = await requireTenant(request, env);
    if (auth instanceof Response) return auth;
    return { tenant: auth.tenantId, canSave: true, store: new D1PlayStore(env.DB) };
  }
  return { tenant: DEMO_TENANT, canSave: false, store: await demo() };
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const notFound = () => json({ error: "Not found" }, 404);
const invalid = (error: z.ZodError) => json({ error: "Invalid request", issues: z.flattenError(error) }, 400);

async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/** What the morning task pushes to the phone: the top play's headline, and a link to the day's page. */
export function notification(plays: Play[], date: string, origin: string) {
  const url = `${origin}/day35/plays/?date=${date}`;
  const open = plays.filter((p) => p.rung !== "caught_up");
  if (open.length === 0) return { title: "All caught up ✨", body: "Everything's out everywhere. Enjoy the quiet.", url };
  const [top, ...rest] = open;
  return {
    title: top!.headline,
    body: rest.length === 0 ? top!.why_now : `Plus ${rest.length} more: ${rest.map((p) => p.headline).join(" · ")}`,
    url,
  };
}

/** Handles `/plays` and `/occasions` under the API prefix. Returns null for any other route. */
export async function handlePlays(request: Request, route: string, env: PlaysEnv): Promise<Response | null> {
  const url = new URL(request.url);
  const method = request.method;
  const parts = route.split("/").filter(Boolean);
  if (parts[0] !== "plays" && !(parts[0] === "occasions" && parts.length === 1)) return null;

  const caller = await callerFor(request, env);
  if (caller instanceof Response) return caller;
  const { tenant, store: plays } = caller;

  if (parts[0] === "occasions" && parts.length === 1 && method === "GET") {
    const from = url.searchParams.get("from") ?? londonDate();
    const withinDays = Math.min(Number(url.searchParams.get("within_days") ?? 30) || 30, 366);
    return json({ occasions: await plays.listOccasions(tenant, { from, withinDays }) });
  }

  // GET /plays?date=YYYY-MM-DD or ?asset_id=...
  if (parts.length === 1 && method === "GET") {
    const assetId = url.searchParams.get("asset_id") ?? undefined;
    const date = assetId ? undefined : (url.searchParams.get("date") ?? londonDate());
    const list = await plays.listPlays(tenant, { runDate: date, assetId });
    return json(date ? { date, notification: notification(list, date, url.origin), plays: list } : { plays: list });
  }

  // POST /plays saves a morning run.
  if (parts.length === 1 && method === "POST") {
    if (!caller.canSave) return json({ error: "Send an API key as Authorization: Bearer <key>, or sign in" }, 401);
    const parsed = newRun.safeParse(await body(request));
    if (!parsed.success) return invalid(parsed.error);
    const saved = await plays.saveRun(tenant, parsed.data);
    const date = saved[0]!.run_date;
    const all = await plays.listPlays(tenant, { runDate: date });
    return json({ date, notification: notification(all, date, url.origin), plays: saved }, 201);
  }

  const id = parts[1]!;

  if (parts.length === 2 && method === "GET") {
    const play = await plays.getPlay(tenant, id);
    return play ? json(play) : notFound();
  }

  // PATCH /plays/:id marks the whole play done, skipped (with a reason) or open again.
  if (parts.length === 2 && method === "PATCH") {
    const parsed = playUpdate.safeParse(await body(request));
    if (!parsed.success) return invalid(parsed.error);
    const play = await plays.updatePlay(tenant, id, parsed.data);
    return play ? json(play) : notFound();
  }

  // PATCH /plays/:id/actions/:actionId ticks one send off, with an optional outcome.
  if (parts.length === 4 && parts[2] === "actions" && method === "PATCH") {
    const parsed = actionUpdate.safeParse(await body(request));
    if (!parsed.success) return invalid(parsed.error);
    const play = await plays.updateAction(tenant, id, parts[3]!, parsed.data);
    return play ? json(play) : notFound();
  }

  return notFound();
}

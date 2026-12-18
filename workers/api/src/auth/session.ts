import { tenantForKey } from "../keys/keys.ts";
import { OWNER_ROLE, workosFor, type AuthEnv, type AuthUser, type Workos } from "./workos.ts";

export const SESSION_COOKIE = "day35_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export type Role = "owner" | "member";

export type Caller = { tenantId: string; via: "key" | "mcp" } | { tenantId: string; via: "session"; user: AuthUser; role: Role };

const json = (body: unknown, status: number) => Response.json(body, { status });
const unauthorised = () => json({ error: "Sign in, or send an API key as Authorization: Bearer <key>" }, 401);
export const signInOff = () => json({ error: "Sign-in isn't switched on yet" }, 503);

export function readCookie(request: Request, name: string): string | null {
  for (const part of request.headers.get("Cookie")?.split(";") ?? []) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
  return null;
}

export const sessionCookie = (sealed: string) => `${SESSION_COOKIE}=${sealed}; Path=/day35; Max-Age=${SESSION_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
export const clearedSessionCookie = () => `${SESSION_COOKIE}=; Path=/day35; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

// WorkOS refresh tokens are single use, so a refreshed session must reach the browser on this response.
const refreshedSessions = new WeakMap<Request, string>();

/** The request's sealed session, as refreshed while checking it. */
export const sealedSessionOf = (request: Request) => refreshedSessions.get(request) ?? readCookie(request, SESSION_COOKIE);

/** Adds the refreshed session cookie, if checking this request refreshed one and the response doesn't set its own. */
export function withSession(request: Request, response: Response): Response {
  const sealed = refreshedSessions.get(request);
  if (!sealed || response.headers.getSetCookie().some((c) => c.startsWith(`${SESSION_COOKIE}=`))) return response;
  const updated = new Response(response.body, response);
  updated.headers.append("Set-Cookie", sessionCookie(sealed));
  return updated;
}

const vouched = new WeakMap<Request, string>();

/**
 * Marks a request this Worker built itself, for a tenant it has already resolved. The MCP server uses it to call
 * other routes in process, since an OAuth token in its `Authorization` header means nothing to them.
 */
export function onBehalfOf(request: Request, tenantId: string): Request {
  vouched.set(request, tenantId);
  return request;
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  const ours = new URL(request.url);
  const theirs = new URL(origin);
  return theirs.origin === ours.origin || (theirs.hostname === "localhost" && ours.hostname === "localhost");
}

export async function identify(request: Request, env: AuthEnv, workos: Workos | null, { keys }: { keys: boolean }): Promise<Caller | Response> {
  const tenantId = keys ? vouched.get(request) : undefined;
  if (tenantId) return { tenantId, via: "mcp" };

  const bearer = request.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (keys && bearer) {
    const tenantId = await tenantForKey(env.DB, bearer);
    return tenantId ? { tenantId, via: "key" } : unauthorised();
  }

  if (!workos) return signInOff();
  const sealed = readCookie(request, SESSION_COOKIE);
  if (!sealed) return unauthorised();

  const session = await workos.checkSession(sealed);
  if (!session.ok || !session.organizationId) return unauthorised();
  if (session.sealedSession) refreshedSessions.set(request, session.sealedSession);
  // SameSite=Lax still lets other build40for40.com apps post here, so writes check the origin too.
  if (!SAFE_METHODS.has(request.method) && !sameOrigin(request)) return json({ error: "Wrong origin" }, 403);
  return { tenantId: session.organizationId, via: "session", user: session.user, role: session.role === OWNER_ROLE ? "owner" : "member" };
}

/**
 * The tenant behind a request: an `Authorization: Bearer <api key>` header or the session cookie.
 * Answers 401 without either, and 503 for a cookie while the WorkOS secrets are missing.
 */
export async function requireTenant(request: Request, env: AuthEnv, workos = workosFor(env)): Promise<{ tenantId: string } | Response> {
  const caller = await identify(request, env, workos, { keys: true });
  return caller instanceof Response ? caller : { tenantId: caller.tenantId };
}

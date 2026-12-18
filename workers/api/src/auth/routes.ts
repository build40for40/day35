import { ensureTenant, forTenant, getTenant, type TenantRow } from "../db/index.ts";
import { handleKeys } from "../keys/routes.ts";
import { clearedSessionCookie, identify, readCookie, SESSION_COOKIE, sessionCookie, signInOff } from "./session.ts";
import { setupStatus } from "./setup.ts";
import { workosFor, type AuthEnv, type AuthUser, type Workos } from "./workos.ts";

const STATE_COOKIE = "day35_auth_state";
const STATE_PATH = "/day35/api/auth";
const AFTER_SIGN_IN = "/day35/start/";
const AFTER_SIGN_OUT = "/day35/plays/";

const json = (body: unknown, status = 200) => Response.json(body, { status });

function redirect(location: string, cookies: string[] = [], status = 302): Response {
  const headers = new Headers({ Location: location });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status, headers });
}

const stateCookie = (state: string, maxAge = 600) => `${STATE_COOKIE}=${state}; Path=${STATE_PATH}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

export const spaceName = (user: AuthUser) => `${user.firstName?.trim() || user.email.split("@")[0]}'s space`;

/** A user's tenant is the first of their organizations this API knows. A new user gets an organization of their own. */
export async function tenantFor(env: AuthEnv, workos: Workos, user: AuthUser, signedInOrg?: string): Promise<TenantRow> {
  const signedInTenant = signedInOrg ? await getTenant(env.DB, signedInOrg) : null;
  if (signedInTenant) return signedInTenant;
  for (const id of await workos.organizationIdsFor(user.id)) {
    const tenant = id === signedInOrg ? null : await getTenant(env.DB, id);
    if (tenant) return tenant;
  }
  const org = await workos.createOrganization(spaceName(user));
  await workos.addAdmin(org.id, user.id);
  return ensureTenant(env.DB, org.id, org.name);
}

async function callback(request: Request, env: AuthEnv, workos: Workos): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || state !== readCookie(request, STATE_COOKIE)) {
    return json({ error: "That sign-in link has gone stale. Start again from /day35/api/auth/login" }, 400);
  }

  const signIn = await workos.signIn(code).catch(() => null);
  if (!signIn) return json({ error: "WorkOS didn't accept that sign-in. Try again" }, 400);

  const tenant = await tenantFor(env, workos, signIn.user, signIn.organizationId);
  const sealed = tenant.id === signIn.organizationId ? signIn.sealedSession : await workos.switchOrganization(signIn.refreshToken, tenant.id);
  return redirect(new URL(AFTER_SIGN_IN, url).toString(), [sessionCookie(sealed), stateCookie("", 0)]);
}

async function logout(request: Request, workos: Workos): Promise<Response> {
  const home = new URL(AFTER_SIGN_OUT, request.url).toString();
  const sealed = readCookie(request, SESSION_COOKIE);
  const workosLogout = sealed ? await workos.logoutUrl(sealed, home) : null;
  return redirect(workosLogout ?? home, [clearedSessionCookie()], 303);
}

/**
 * `/auth/login`, `/auth/callback`, `/auth/logout`, `/me` and `/keys` under the API prefix.
 * Returns null for any other route.
 */
export async function handleAuth(request: Request, route: string, env: AuthEnv, workos = workosFor(env)): Promise<Response | null> {
  const { method } = request;

  if (route === "/auth/login" && method === "GET") {
    if (!workos) return signInOff();
    const state = crypto.randomUUID();
    const redirectUri = new URL("/day35/api/auth/callback", request.url).toString();
    return redirect(workos.authorizationUrl(redirectUri, state), [stateCookie(state)]);
  }

  if (route === "/auth/callback" && method === "GET") return workos ? callback(request, env, workos) : signInOff();
  if (route === "/auth/logout" && method === "POST") return workos ? logout(request, workos) : signInOff();

  if (route === "/me" && method === "GET") {
    const caller = await identify(request, env, workos, { keys: true });
    if (caller instanceof Response) return caller;
    const [tenant, setup] = await Promise.all([getTenant(env.DB, caller.tenantId), setupStatus(forTenant(env.DB, caller.tenantId))]);
    const user = caller.via === "session" ? { id: caller.user.id, email: caller.user.email, first_name: caller.user.firstName, last_name: caller.user.lastName } : null;
    return json({ user, tenant: { id: caller.tenantId, name: tenant?.name ?? null }, setup });
  }

  if (route === "/keys" || route.startsWith("/keys/")) {
    // Only a signed-in person manages keys, so a leaked key can't mint more.
    const caller = await identify(request, env, workos, { keys: false });
    if (caller instanceof Response) return caller;
    return handleKeys(request, route, forTenant(env.DB, caller.tenantId));
  }

  return null;
}

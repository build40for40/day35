import { getTenant, getTenants, lastSpace, rememberSpace, type TenantRow } from "../db/index.ts";
import { identify, sealedSessionOf, sessionCookie, type Role } from "./session.ts";
import { OWNER_ROLE, type AuthEnv, type ChooseOrganization, type Workos } from "./workos.ts";

export interface Space {
  id: string;
  name: string;
  role: Role;
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

/** The user's organizations that are spaces here, with their role in each. Other apps' organizations are left out. */
export async function spacesOf(d1: D1Database, workos: Workos, userId: string): Promise<Space[]> {
  const roles = await workos.rolesFor(userId);
  const tenants = await getTenants(d1, roles.map((r) => r.organizationId));
  return tenants.map((t) => ({
    id: t.id,
    name: t.name,
    role: roles.find((r) => r.organizationId === t.id)?.role === OWNER_ROLE ? "owner" : "member",
  }));
}

/** The space to open, if the user has one: the one they used last, then the one WorkOS signed them in to, then their first. */
export async function existingSpace(d1: D1Database, workos: Workos, userId: string, signedInOrg?: string): Promise<TenantRow | null> {
  const [spaces, last] = await Promise.all([spacesOf(d1, workos, userId), lastSpace(d1, userId)]);
  const preferred = [last, signedInOrg].find((id) => id && spaces.some((s) => s.id === id));
  for (const id of [preferred, signedInOrg, spaces[0]?.id]) {
    const tenant = id ? await getTenant(d1, id) : null;
    if (tenant) return tenant;
  }
  return null;
}

/** When WorkOS asks which organization to finish signing in to: the last space used, then any space, then whatever's first. */
export const chooseOrganization =
  (d1: D1Database): ChooseOrganization =>
  async (user, organizationIds) => {
    const last = await lastSpace(d1, user.id);
    if (last && organizationIds.includes(last)) return last;
    return (await getTenants(d1, organizationIds))[0]?.id ?? organizationIds[0]!;
  };

/** `GET /spaces` and `POST /spaces/:id` for a signed-in person. Returns null for any other route. */
export async function handleSpaces(request: Request, route: string, env: AuthEnv, workos: Workos | null): Promise<Response | null> {
  const [section, id, ...rest] = route.split("/").filter(Boolean);
  if (section !== "spaces" || rest.length) return null;

  const caller = await identify(request, env, workos, { keys: false });
  if (caller instanceof Response) return caller;
  if (caller.via !== "session") return json({ error: "Sign in to switch spaces" }, 401);
  const spaces = await spacesOf(env.DB, workos!, caller.user.id);

  if (!id && request.method === "GET") return json({ spaces: spaces.map((s) => ({ ...s, current: s.id === caller.tenantId })) });

  if (id && request.method === "POST") {
    if (!spaces.some((s) => s.id === id)) return json({ error: "You're not in that space" }, 404);
    const sealed = await workos!.switchSession(sealedSessionOf(request)!, id);
    if (!sealed) return json({ error: "WorkOS wouldn't switch spaces. Sign in again" }, 401);
    await rememberSpace(env.DB, caller.user.id, id);
    return new Response(null, { status: 204, headers: { "Set-Cookie": sessionCookie(sealed) } });
  }

  return json({ error: "Method not allowed" }, 405);
}

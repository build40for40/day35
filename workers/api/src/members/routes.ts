import { z } from "zod";
import { identify } from "../auth/session.ts";
import type { AuthEnv, Workos } from "../auth/workos.ts";
import { forTenant } from "../db/index.ts";
import { createInvite, listOpenInvites, previewInvite, revokeInvite } from "./invites.ts";
import { joinUrl, listMembers, MemberError, removeMember } from "./members.ts";

const newInvite = z.object({ label: z.string().trim().max(100).optional() }).optional();

const json = (body: unknown, status = 200) => Response.json(body, { status });
const noContent = () => new Response(null, { status: 204 });
const notFound = () => json({ error: "Not found" }, 404);

/**
 * `GET /join/:token` for anyone holding a link, and the owner's `/members` and `/invites` routes.
 * Returns null for any other route.
 */
export async function handleMembers(request: Request, route: string, env: AuthEnv, workos: Workos | null): Promise<Response | null> {
  const [section, id, ...rest] = route.split("/").filter(Boolean);
  if (rest.length || !["join", "members", "invites"].includes(section ?? "")) return null;
  const { method } = request;

  if (section === "join") {
    if (!id || method !== "GET") return notFound();
    const preview = await previewInvite(env.DB, id);
    return preview ? json(preview) : json({ error: "That invite has been used, revoked or has expired. Ask for a fresh one" }, 404);
  }

  const caller = await identify(request, env, workos, { keys: false });
  if (caller instanceof Response) return caller;
  if (caller.via !== "session" || caller.role !== "owner") return json({ error: "Only the owner of this space can manage its members" }, 403);
  const { tenantId, user } = caller;

  if (section === "members") {
    if (!id && method === "GET") return json({ members: await listMembers(workos!, tenantId, user.id) });
    if (id && method === "DELETE") {
      try {
        await removeMember(workos!, tenantId, id);
        return noContent();
      } catch (error) {
        if (error instanceof MemberError) return json({ error: error.message }, error.status);
        throw error;
      }
    }
  }

  if (section === "invites") {
    const db = forTenant(env.DB, tenantId);
    if (!id && method === "GET") return json({ invites: await listOpenInvites(db) });
    if (!id && method === "POST") {
      const parsed = newInvite.safeParse(await request.json().catch(() => undefined));
      if (!parsed.success) return json({ error: "A label is at most 100 characters", issues: z.flattenError(parsed.error) }, 400);
      const { token, ...invite } = await createInvite(db, user, parsed.data?.label || null);
      return json({ ...invite, url: joinUrl(token, request.url) }, 201);
    }
    if (id && method === "DELETE") return (await revokeInvite(db, id)) ? noContent() : notFound();
  }

  return json({ error: "Method not allowed" }, 405);
}

import { z } from "zod";
import type { TenantDb } from "../db/index.ts";
import { createKey, listKeys, revokeKey } from "./keys.ts";

const newKey = z.object({ name: z.string().trim().min(1).max(100) });

const json = (body: unknown, status = 200) => Response.json(body, { status });

/** `GET /keys`, `POST /keys` and `DELETE /keys/:id` for one tenant. Returns null for any other route. */
export async function handleKeys(request: Request, route: string, db: TenantDb): Promise<Response | null> {
  const parts = route.split("/").filter(Boolean);
  if (parts[0] !== "keys" || parts.length > 2) return null;

  if (parts.length === 1 && request.method === "GET") return json({ keys: await listKeys(db) });

  if (parts.length === 1 && request.method === "POST") {
    const parsed = newKey.safeParse(await request.json().catch(() => undefined));
    if (!parsed.success) return json({ error: "Give the key a name", issues: z.flattenError(parsed.error) }, 400);
    return json(await createKey(db, parsed.data.name), 201);
  }

  if (parts.length === 2 && request.method === "DELETE") {
    return (await revokeKey(db, parts[1]!)) ? new Response(null, { status: 204 }) : json({ error: "Not found" }, 404);
  }

  return json({ error: "Method not allowed" }, 405);
}

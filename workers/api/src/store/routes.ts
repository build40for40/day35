import { z } from "zod";
import { forTenant } from "../db/index.ts";
import { getAsset, listAssets, updateTags } from "./assets.ts";
import { getAudienceMember, listAudience, logContact } from "./audience.ts";
import { listGaps } from "./gaps.ts";
import { related } from "./related.ts";
import { listMatchReviews, settleMatch } from "./reviews.ts";
import { StoreError } from "./schema.ts";
import { addTopic, listTopics, rejectTopic, updateTopic } from "./topics.ts";
import { listWorks } from "./works.ts";

export type StoreEnv = Pick<Env, "DB" | "INGEST">;

const json = (body: unknown, status = 200) => Response.json(body, { status });
const notFound = () => json({ error: "Not found" }, 404);
const found = (body: unknown) => (body === null ? notFound() : json(body));

function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

async function body(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new StoreError(400, "The body must be JSON");
  }
}

/**
 * The store routes for one tenant that the caller has already resolved: assets, works, audience, topics,
 * the work match review queue, gaps and related work. Returns null for any other route.
 */
export async function handleStore(request: Request, route: string, env: StoreEnv, tenantId: string): Promise<Response | null> {
  const { method } = request;
  const url = new URL(request.url);
  const query = Object.fromEntries(url.searchParams);
  const parts = route.split("/").filter(Boolean).map(decode);
  if (parts.includes(null)) return null;
  const [resource, id, ...rest] = parts as string[];
  if (rest.length > 0) return null;
  const db = forTenant(env.DB, tenantId);

  try {
    switch (resource) {
      case "assets":
        if (!id && method === "GET") return json(await listAssets(db, query));
        if (id && method === "GET") return found(await getAsset(db, id));
        if (id && method === "PATCH") return found(await updateTags(db, id, await body(request)));
        return null;
      case "works":
        if (!id && method === "GET") return json(await listWorks(db, query));
        return null;
      case "audience":
        if (!id && method === "GET") return json(await listAudience(db, query));
        if (id && method === "GET") return found(await getAudienceMember(db, id));
        if (id && method === "PATCH") return found(await logContact(db, id, await body(request)));
        return null;
      case "topics":
        if (!id && method === "GET") return json(await listTopics(db, query.status));
        if (!id && method === "POST") return json(await addTopic(db, await body(request)), 201);
        if (id && method === "PATCH") return found(await updateTopic(db, id, await body(request)));
        if (id && method === "DELETE") return (await rejectTopic(db, id)) ? new Response(null, { status: 204 }) : notFound();
        return null;
      case "work-matches":
        if (id) return null;
        if (method === "GET") return json(await listMatchReviews(db, Number(query.limit ?? 50) || 50));
        if (method === "PATCH") return found(await settleMatch(db, env.INGEST, await body(request)));
        return null;
      case "gaps":
        if (!id && method === "GET") return json(await listGaps(db, query));
        return null;
      case "related":
        if (!id && method === "GET") return json(await related(db, query));
        return null;
      default:
        return null;
    }
  } catch (error) {
    if (error instanceof z.ZodError) return json({ error: "Invalid request", issues: z.flattenError(error) }, 400);
    if (error instanceof StoreError) return json({ error: error.message }, error.status);
    throw error;
  }
}

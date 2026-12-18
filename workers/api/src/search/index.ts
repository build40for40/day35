import { z } from "zod";
import { forTenant } from "../db/index.ts";
import { searchAudience } from "./audience.ts";
import { searchContent } from "./content.ts";
import { SearchError, type SearchDeps, type SearchServices } from "./deps.ts";
import type { AudienceQuery, ContentQuery } from "./schema.ts";

export { MemoryVectorIndex } from "./memory-vectors.ts";
export { audienceQuery, contentQuery, type AudienceQuery, type ContentQuery } from "./schema.ts";
export { vectorizeIndex, type VectorIndex } from "./vectors.ts";
export type { Amplifier, Reason } from "./audience.ts";
export type { ContentResult } from "./content.ts";
export { SearchError, type SearchDeps, type SearchServices };

/** The search core, for the MCP tools to call without HTTP. Every call is scoped to the tenant it's given. */
export function createSearch({ db, ...services }: SearchDeps) {
  return {
    content: (tenantId: string, input: ContentQuery) => searchContent(forTenant(db, tenantId), services, input),
    audience: (tenantId: string, input: AudienceQuery) => searchAudience(forTenant(db, tenantId), services, input),
  };
}

export type Search = ReturnType<typeof createSearch>;

const json = (body: unknown, status = 200) => Response.json(body, { status });

/** Handles `POST /search/content` and `POST /search/audience`. Returns null for any other route. */
export async function handleSearch(
  request: Request,
  route: string,
  env: Pick<Env, "DB">,
  tenantId: string,
  services: SearchServices,
): Promise<Response | null> {
  const kind = route === "/search/content" ? "content" : route === "/search/audience" ? "audience" : null;
  if (!kind) return null;
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "The body must be JSON" }, 400);
  }

  const search = createSearch({ db: env.DB, ...services });
  try {
    return json(kind === "content" ? await search.content(tenantId, body as ContentQuery) : await search.audience(tenantId, body as AudienceQuery));
  } catch (error) {
    if (error instanceof z.ZodError) return json({ error: "Invalid request", issues: z.flattenError(error) }, 400);
    if (error instanceof SearchError) return json({ error: error.message }, error.status);
    throw error;
  }
}

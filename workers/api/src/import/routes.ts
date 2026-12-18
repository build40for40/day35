import {
  RelationshipListSchema,
  ShowListSchema,
  SubKindListSchema,
  SubPlatformListSchema,
  SubSegmentListSchema,
  TopicListSchema,
  type SubValue,
} from "@day35/ontology";
import { z } from "zod";
import { forTenant } from "../db/index.ts";
import { MAX_RECORDS, deleteAsset, deleteAudienceMember, importJsonl } from "./records.ts";
import { SUB_LISTS, readVocabulary, replaceRelationships, replaceShows, replaceSubValues, replaceTopics, type SubListName } from "./vocabulary.ts";

export type ImportEnv = Pick<Env, "DB" | "INGEST">;

const json = (body: unknown, status = 200) => Response.json(body, { status });
const notFound = () => json({ error: "Not found" }, 404);

const SUB_LIST_SCHEMAS: Record<SubListName, z.ZodType<SubValue[]>> = {
  "sub-kinds": SubKindListSchema,
  "sub-platforms": SubPlatformListSchema,
  "sub-segments": SubSegmentListSchema,
};
const isSubList = (name: string): name is SubListName => Object.hasOwn(SUB_LISTS, name);

async function putList<T>(request: Request, name: string, schema: z.ZodType<T[]>, replace: (list: T[]) => Promise<void>): Promise<Response> {
  const parsed = schema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) return json({ error: `Invalid ${name} list`, issues: z.flattenError(parsed.error) }, 400);
  await replace(parsed.data);
  return json({ [name]: parsed.data.length });
}

function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * Handles the bridge in: `/vocabulary`, `/import` and the delete routes, for one tenant that the caller
 * has already resolved. Returns null for any other route.
 */
export async function handleImport(request: Request, route: string, env: ImportEnv, tenantId: string): Promise<Response | null> {
  const method = request.method;
  const parts = route.split("/").filter(Boolean).map(decode);
  if (parts.includes(null)) return null;
  const db = forTenant(env.DB, tenantId);

  if (parts[0] === "vocabulary") {
    if (parts.length === 1 && method === "GET") return json(await readVocabulary(db));
    if (parts.length === 2 && method === "PUT") {
      if (parts[1] === "topics") return putList(request, "topics", TopicListSchema, (list) => replaceTopics(db, list));
      if (parts[1] === "shows") return putList(request, "shows", ShowListSchema, (list) => replaceShows(db, list));
      if (parts[1] === "relationships") return putList(request, "relationships", RelationshipListSchema, (list) => replaceRelationships(db, list));
      const name = parts[1]!;
      if (isSubList(name)) return putList(request, name, SUB_LIST_SCHEMAS[name], (list) => replaceSubValues(db, name, list));
    }
    return notFound();
  }

  if (parts[0] === "import" && parts.length === 1 && method === "POST") {
    const source = await request.text();
    const records = source.split("\n").filter((line) => line.trim() !== "").length;
    if (records === 0) return json({ error: "Send JSON Lines of contract records" }, 400);
    if (records > MAX_RECORDS) return json({ error: `At most ${MAX_RECORDS} records a request, this one has ${records}` }, 413);
    return json(await importJsonl(db, env.INGEST, source));
  }

  if (parts.length === 2 && method === "DELETE" && (parts[0] === "assets" || parts[0] === "audience")) {
    const remove = parts[0] === "assets" ? deleteAsset : deleteAudienceMember;
    return (await remove(db, env.INGEST, parts[1]!)) ? new Response(null, { status: 204 }) : notFound();
  }

  return null;
}

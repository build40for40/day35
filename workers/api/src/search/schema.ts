import { language as contractLanguage, timeliness as contractTimeliness } from "@day35/ontology";
import { z } from "zod";

const language = z.enum(contractLanguage.options);
const timeliness = z.enum(contractTimeliness.options);

const id = z.string().trim().min(1).max(200);
const isoDate = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)), "must be an ISO 8601 date or time")
  .transform((s) => new Date(s).toISOString());

export const contentFilters = z.strictObject({
  show: id.optional(),
  kind: id.optional(),
  language: language.optional(),
  topic: id.optional(),
  published_after: isoDate.optional(),
  timeliness: timeliness.optional(),
});
export type ContentFilters = z.infer<typeof contentFilters>;

export const contentQuery = z.strictObject({
  query: z.string().trim().min(1).max(2000),
  filters: contentFilters.optional(),
  limit: z.number().int().min(1).max(20).default(10),
});
export type ContentQuery = z.input<typeof contentQuery>;

export const audienceQuery = z
  .strictObject({
    asset_id: id.optional(),
    query: z.string().trim().min(1).max(2000).optional(),
    topic_ids: z.array(id).max(50).optional(),
    limit: z.number().int().min(1).max(50).default(10),
  })
  .refine((q) => q.asset_id || q.query || q.topic_ids?.length, "give asset_id, query or topic_ids");
export type AudienceQuery = z.input<typeof audienceQuery>;

import { z } from "zod";
import { language, slug } from "./enums.ts";

const text = z.string().min(1);

/**
 * A topic is a record, not just a label. The `belongs` and `not_belongs` lines are what an agent reads to decide,
 * so they matter more than the name.
 */
export const TopicSchema = z.strictObject({
  id: slug,
  label_en: text,
  label_fr: text,
  belongs: text,
  not_belongs: text.nullable(),
});
export const ShowSchema = z.strictObject({ id: slug, label: text, language });
export const RelationshipSchema = z.strictObject({ id: slug, label: text });

export type Topic = z.infer<typeof TopicSchema>;
export type Show = z.infer<typeof ShowSchema>;
export type Relationship = z.infer<typeof RelationshipSchema>;

function list<T extends { id: string }>(item: z.ZodType<T>) {
  return z.array(item).superRefine((items, ctx) => {
    const ids = items.map((entry) => entry.id);
    const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
    if (repeated.length > 0) ctx.addIssue({ code: "custom", message: `has duplicate ids: ${[...new Set(repeated)].join(", ")}` });
  });
}

/** A tenant's own lists, in the shape of the files in `seeds/<tenant>/`. The contract fixes the shape and the tenant supplies the values. */
export const TopicListSchema = list(TopicSchema);
export const ShowListSchema = list(ShowSchema);
export const RelationshipListSchema = list(RelationshipSchema);

export const listIds = (items: readonly { id: string }[]): Set<string> => new Set(items.map((item) => item.id));

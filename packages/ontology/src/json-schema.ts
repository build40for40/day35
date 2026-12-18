import { z } from "zod";
import { AudienceMemberSchema } from "./audience.ts";
import { ExtractedAssetSchema } from "./asset.ts";

/**
 * JSON Schema versions of the two record types, for tools that can't run TypeScript.
 * They cover keys, types and enums. The rules that span fields (needs_review, metric applicability,
 * duplicates) and records (parent ids) are only enforced by the validator.
 */
export function buildJsonSchemas(): Record<"asset" | "audience-member", string> {
  const render = (schema: z.ZodType) => `${JSON.stringify(z.toJSONSchema(schema), null, 2)}\n`;
  return { asset: render(ExtractedAssetSchema), "audience-member": render(AudienceMemberSchema) };
}

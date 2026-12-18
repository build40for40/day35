import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildJsonSchemas } from "../src/json-schema.ts";

const dir = fileURLToPath(new URL("../schema/", import.meta.url));
mkdirSync(dir, { recursive: true });
for (const [name, json] of Object.entries(buildJsonSchemas())) {
  writeFileSync(`${dir}${name}.schema.json`, json);
  console.log(`wrote schema/${name}.schema.json`);
}

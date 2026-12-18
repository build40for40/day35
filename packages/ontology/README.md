# @day35/ontology

The machine-checkable version of [`docs/ontology.md`](../../docs/ontology.md). The document is the contract and this package enforces it, so they change together and share a contract version.

- `src/` has the Zod schemas for asset and audience records, a validator and a CLI.
- `schema/` has the same record shapes as JSON Schema, for tools that can't run TypeScript. Regenerate with `pnpm --filter @day35/ontology schema`. A test fails if the files are out of date.
- `test/` uses obviously fake records. Real audience data never goes in this repo.

## Check an extraction

An extractor writes JSON Lines, one record per line. Check it with:

```bash
pnpm --filter @day35/ontology validate path/to/records.jsonl
pnpm --filter @day35/ontology validate path/to/records.jsonl --topics path/to/topics.json
```

`topics.json` is an array of approved topic ids. Leave the flag out until the topic list exists. The command prints the run report (valid and invalid counts, the failing lines and which assets need a human review) and exits 1 if anything fails.

## What it enforces

Beyond keys, types and enums, the validator enforces the contract's cross-field rules (`needs_review` matches the confidence, a derivative can't list missing derivatives, metrics only on the kinds they apply to, no duplicates) and cross-record rules (unique ids, a parent that exists, topics from the approved list). The JSON Schema files can't express those rules.

## Using it from code

```ts
import { validateRecord } from "@day35/ontology";

const result = validateRecord(JSON.parse(line));
if (!result.ok) console.error(result.issues);
```

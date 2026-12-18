# @day35/ontology

The machine-checkable version of [`docs/ontology.md`](../../docs/ontology.md). The document is the contract and this package enforces it, so they change together and share a contract version.

- `src/` has the Zod schemas for asset and audience records, the shape of a tenant's lists (topics with their parents, shows, relationships, sub-values), the topic split proposal record, the broadness and unsorted reports, a validator and a CLI.
- `schema/` has the same record shapes as JSON Schema, for tools that can't run TypeScript. Regenerate with `pnpm --filter @day35/ontology schema`. A test fails if the files are out of date.
- `test/` uses obviously fake records. Real audience data never goes in this repo.

The package holds structure only. A tenant's own topics, shows and relationships are data, kept in `seeds/<tenant>/` at the repo root or loaded by the tenant, and the validator takes them as arguments.

## Make the tagging brief

To onboard a tenant, turn its topic list into the brief an agent reads before tagging a transcript (see [the method](../../docs/ontology-method.md)):

```bash
pnpm --filter @day35/ontology brief --tenant "Acme" --about "Who they are and what the content is." \
  --topics seeds/<tenant>/topics.json --version 1 [--transcript-note "Speakers are not labelled."]
```

It prints markdown. The rules in it are the same for every tenant. Only the description and the topic list change. A test checks that every folder in `seeds/` holds valid lists.

## Check an extraction

An extractor writes JSON Lines, one record per line. Check it with:

```bash
pnpm --filter @day35/ontology validate path/to/records.jsonl
pnpm --filter @day35/ontology validate path/to/records.jsonl \
  --topics seeds/ovni/topics.json --shows seeds/ovni/shows.json --relationships seeds/ovni/relationships.json
```

Each flag takes one of a tenant's list files, in the shape of the files in `seeds/<tenant>/`, and checks the records against that list. Leave a flag out to skip that check. Three more list flags (`--sub-kinds`, `--sub-platforms`, `--sub-segments`) check the tenant's sub-values, `--topic-version <n>` lists assets tagged against an older topic list, and `--broadness` (with `--topics`) reports which topics are too broad or too narrow and what is still to sort after a split. Paths are relative to where you run pnpm. The command prints the run report (valid and invalid counts, the failing lines and which assets need a human review), exits 1 if a record fails, and exits 2 if a list file is not in the seed shape.

## What it enforces

Beyond keys, types and enums, the validator enforces the contract's cross-field rules (`needs_review` matches the confidence, `tag_confidence` is the lowest topic confidence, a derivative can't list missing derivatives, metrics only on the kinds they apply to, no duplicates) and cross-record rules (unique ids, a parent that exists, topics, shows and relationships from the tenant's lists). The JSON Schema files can't express those rules.

## Using it from code

```ts
import { validateRecord } from "@day35/ontology";

const result = validateRecord(JSON.parse(line));
if (!result.ok) console.error(result.issues);
```

Load a tenant's list files with `TopicListSchema`, `ShowListSchema` and `RelationshipListSchema`, and pass their ids to the validator:

```ts
import { TopicListSchema, listIds, validateJsonl } from "@day35/ontology";

const topics = TopicListSchema.parse(topicsJson);
const report = validateJsonl(source, { topicIds: listIds(topics) });
```

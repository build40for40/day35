---
name: onboard-tenant
description: Onboard a new tenant onto the content store. Pre-fills the twelve intake answers from public pages, drafts the topic list, builds the tagging brief, tags a sample of 10 or more assets, validates and reports, so the only thing left for a person is review. Use when someone says "onboard a tenant", "set up the ontology for X", "new creator", "run the intake", "build the brief for X" or "tag a sample for X".
---

# Onboard a tenant

Runs `docs/ontology-method.md` for one tenant, end to end, and stops at the points where a person has to decide. Read that doc first. This file is the order to run it in, not a copy of it.

The tenant's content and tags are private. Transcripts, extracted records and tagged output stay in a scratch folder outside the repo and are never committed. Only the tenant's seed lists (`seeds/<tenant>/`) go in the repo, and only once a person has approved them. Never post or message anyone for the tenant.

## 1. Intake (method step 0)

1. Copy the shape of `docs/onboarding-intake.md` into `seeds/<tenant>/onboarding.md`.
2. Fill in every answer you can from the tenant's **public** pages: website, newsletter archive, feed, linked profiles. Mark each answer `public` (with its source), `inferred` (with what it rests on) or `ask`. Never guess and call it `public`. Never go behind a login.
3. Collect the `ask` answers into a short question list for the tenant. Answers 1 to 7 block the first tagging run.

**Stop and show the person** the filled-in intake and the question list.

## 2. Draft the lists (steps 1 to 4)

1. From answers 2 and 6, write the jobs the store must do (find, choose, match, measure).
2. Draft `topics.json`, `shows.json` and `relationships.json` (and sub-kinds and sub-platforms if needed) in `seeds/<tenant>/`. Use the tenant's own words, two levels of topics at most, English and French labels, and a `belongs` and `not_belongs` line for each topic.
3. Check they load: `pnpm --filter @day35/ontology test`.

**Stop and ask the named sign-off person** (intake answer 7) to approve the topic list. Nothing is tagged on an unapproved list.

## 3. Brief and first tagging round (step 5)

1. Build the brief: `pnpm --filter @day35/ontology brief --tenant "<name>" --about "<answer 1>" --topics seeds/<tenant>/topics.json --version 1`. Add `--asset-prefix for_` if the list has whole-asset topics. Keep only the markdown (`sed -n '/^# /,$p'`).
2. Tag 10 or more assets with one agent each, in parallel, reading the brief and the contract. Write records as JSON Lines in the scratch folder.
3. Validate: `pnpm --filter @day35/ontology validate <records.jsonl> --topics ... --shows ... --relationships ... --topic-version 1 --broadness`.

## 4. Report, then review time only (steps 6 and 7)

Give the person one short report: how many records are valid, how many need review, untagged share, topics flagged too broad or unused, and gap suggestions that recur on two or more assets. Say plainly that confidence numbers are uncalibrated until a person has hand-checked two or three assets.

**Ask the person to** hand-check two or three assets, and to approve or reject each proposed split, merge or new topic. Each approval bumps the topic list version and the sample is re-tagged on the new list. A person approves every change. The agent only proposes.

Done when: the lists are approved, a sample of 10 or more validates with no invalid records, and every change since the first draft has a recorded reason.

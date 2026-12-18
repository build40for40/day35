# Morning plays evals

How the host's feedback stays learned. Three layers, from quickest to sturdiest:

1. **Notes.** The host's corrections for their own space, saved with `day35.addNote` and read first every morning. Taste, not rules.
2. **The playbook** (`../SKILL.md`). Lessons that hold for every host.
3. **Evals, here.** Every lesson that can be checked becomes a case, so a playbook change that brings an old mistake back fails before it ships.

`lessons.md` is the ledger: each lesson, the code check that enforces it and the case that judges it.

## Two kinds of check

- **Code checks** are exact. They live in `workers/api/src/plays/checks.ts`, run on every `day35.savePlays` (the response's `checks`, which the playbook must fix before finishing) and in the API's tests, which load every case's `rejected-run.json` and expect the rules in its `rejected_run_trips` to fire.
- **Judged checks** need taste ("would a founder find this annoying?"). Each case lists them in `case.json` under `judged`, and Claude grades a run against them with the host's words in `expect.md`.

## A case

`cases/<name>/` holds:

- `case.json`: the morning (date, notes, occasions, assets, people), the `lessons` it teaches, the rules the rejected run must trip (`rejected_run_trips`), and the `judged` questions. Everything is made up: no real people or posts.
- `rejected-run.json`: the run the host pushed back on, kept so the checks prove they'd have caught it.
- `expect.md`: what a good run does, in the host's terms.

## Running one

1. In Claude, with this skill, run the morning against the case instead of the tools: "Run my morning plays for `cases/year-in-review/case.json`. Don't call the store; the case is everything you know. Write the run to `run.json`."
2. Code checks: `pnpm --filter api check-plays skills/morning-plays/evals/run.json`. Anything at level `fix` fails.
3. Judged checks: ask Claude to grade `run.json` against the case's `judged` questions and `expect.md`, one pass or fail with a line of reasoning each.

## Adding a lesson

When the host corrects something that should hold for everyone:

1. Add the rule to `../SKILL.md`.
2. If it can be checked in code, add a rule to `checks.ts` with a test.
3. Add or extend a case: the morning that taught it, the run they rejected and what good looks like.
4. Add a row to `lessons.md`.

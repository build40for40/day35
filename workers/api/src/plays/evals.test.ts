import { describe, expect, it } from "vitest";
import { checkRun } from "./checks.ts";
import { newRun } from "./schema.ts";

// Every eval case in skills/morning-plays/evals/ keeps the run the host rejected. The checks must still catch it,
// so a change to checks.ts can't quietly forget a lesson.

declare global {
  interface ImportMeta {
    glob<T>(pattern: string, options: { eager: true; import: "default" }): Record<string, T>;
  }
}

type Case = { name: string; rejected_run_trips: string[] };
const cases = import.meta.glob<Case>("../../../../skills/morning-plays/evals/cases/*/case.json", { eager: true, import: "default" });
const runs = import.meta.glob<unknown>("../../../../skills/morning-plays/evals/cases/*/rejected-run.json", { eager: true, import: "default" });

describe("the morning plays evals", () => {
  it("has cases", () => {
    expect(Object.keys(cases).length).toBeGreaterThan(0);
  });

  for (const [path, c] of Object.entries(cases)) {
    it(`catches what the host rejected in ${c.name}`, () => {
      const run = runs[path.replace("case.json", "rejected-run.json")];
      expect(run, `${c.name} needs a rejected-run.json`).toBeDefined();
      const tripped = new Set(checkRun(newRun.parse(run)).map((check) => check.rule));
      for (const rule of c.rejected_run_trips) expect(tripped, `${c.name} should trip ${rule}`).toContain(rule);
    });
  }
});

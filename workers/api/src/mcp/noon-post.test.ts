import { describe, expect, it } from "vitest";
import { NOON_POST } from "./playbook.ts";

declare global {
  interface ImportMeta {
    glob<T>(pattern: string, options: { eager: true; import: "default"; query: "?raw" }): Record<string, T>;
  }
}

const skill = Object.values(import.meta.glob<string>("../../../../skills/noon-post/SKILL.md", { eager: true, import: "default", query: "?raw" }))[0];

describe("the Noon Post playbook", () => {
  it("is the skill as it stands. If this fails, run `pnpm --filter api playbook`", () => {
    expect(skill).toBeDefined();
    expect(NOON_POST).toBe(skill);
  });

  it("goes by its own name", () => {
    expect(NOON_POST).toMatch(/^---\nname: noon-post\n/);
    expect(NOON_POST).toContain("Run my Noon Post");
  });

  it("checks setup before anything else, so a new space gets onboarded first", () => {
    const setup = NOON_POST.indexOf("Call `get_onboarding` before anything else");
    expect(setup).toBeGreaterThan(-1);
    expect(setup).toBeLessThan(NOON_POST.indexOf("**Notes first.**"));
  });
});

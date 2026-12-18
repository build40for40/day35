import { describe, expect, it } from "vitest";
import { createRobotsGate, isAllowed, parseRobots } from "./robots.ts";
import { fakeFetch } from "./test-fixtures.ts";

describe("robots.txt", () => {
  it("uses our own group over the star group, and the longest rule wins", () => {
    const text = `User-agent: *\nDisallow: /\n\nUser-agent: day35-analytics\nDisallow: /private\nAllow: /private/open`;
    const rules = parseRobots(text);
    expect(isAllowed(rules, "/watch")).toBe(true);
    expect(isAllowed(rules, "/private/x")).toBe(false);
    expect(isAllowed(rules, "/private/open/x")).toBe(true);
  });

  it("supports wildcards, end anchors and ignores comments", () => {
    const rules = parseRobots("User-agent: *\n# nope\nDisallow: /*.pdf$\nDisallow: /a*b");
    expect(isAllowed(rules, "/file.pdf")).toBe(false);
    expect(isAllowed(rules, "/file.pdf?x=1")).toBe(true);
    expect(isAllowed(rules, "/axxb")).toBe(false);
    expect(isAllowed(rules, "/ok")).toBe(true);
  });

  it("treats a blanket disallow as disallowed and an empty file as allowed", () => {
    expect(isAllowed(parseRobots("User-agent: *\nDisallow: /"), "/anything")).toBe(false);
    expect(isAllowed(parseRobots(""), "/anything")).toBe(true);
  });

  it("fetches a host's robots.txt once, and reports unreachable on a server error", async () => {
    const { fetch, calls } = fakeFetch({
      "https://a.example/robots.txt": "User-agent: *\nDisallow: /no",
      "https://b.example/robots.txt": { status: 503 },
      "https://c.example/robots.txt": { status: 404 },
    });
    const gate = createRobotsGate(fetch);
    expect(await gate.check(new URL("https://a.example/yes"))).toBe("allowed");
    expect(await gate.check(new URL("https://a.example/no"))).toBe("disallowed");
    expect(calls.filter((c) => c.startsWith("https://a.example"))).toHaveLength(1);
    expect(await gate.check(new URL("https://b.example/x"))).toBe("unreachable");
    expect(await gate.check(new URL("https://c.example/x"))).toBe("allowed");
  });
});

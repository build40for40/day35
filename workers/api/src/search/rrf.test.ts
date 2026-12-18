import { describe, expect, it } from "vitest";
import { ftsQuery, fuse } from "./rrf.ts";

describe("fuse", () => {
  it("ranks an id found by both lists above ids found by one", () => {
    const fused = fuse([
      ["a", "both", "b"],
      ["c", "both", "d"],
    ]);
    expect(fused[0]).toEqual({ id: "both", score: 2 / 62, ranks: [2, 2] });
    expect(fused.map((f) => f.id)).toEqual(["both", "a", "c", "b", "d"]);
  });

  it("scores each list by 1 / (60 + rank) and records missing ranks as null", () => {
    const [top, second] = fuse([["x"], ["y", "x"]]);
    expect(top).toEqual({ id: "x", score: 1 / 61 + 1 / 62, ranks: [1, 2] });
    expect(second).toEqual({ id: "y", score: 1 / 61, ranks: [null, 1] });
  });
});

describe("ftsQuery", () => {
  it("quotes each word so query syntax in the text is inert", () => {
    expect(ftsQuery('Zorblax AND "NEAR(x)" -réseau')).toBe('"zorblax" OR "and" OR "near" OR "réseau"');
  });

  it("returns null when there's nothing to match", () => {
    expect(ftsQuery("?! -")).toBeNull();
  });
});

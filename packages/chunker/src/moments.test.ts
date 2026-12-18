import { describe, expect, it } from "vitest";
import { assignMoments } from "./moments.ts";
import type { Chunk } from "./types.ts";

function chunk(startMs: number | null, endMs: number | null, ordinal = 1): Chunk {
  return {
    ordinal,
    kind: "passage",
    text: "fake",
    charStart: 0,
    charEnd: 4,
    position: 0,
    timing: startMs === null ? "none" : "exact",
    startMs,
    endMs,
    speakers: [],
  };
}

const moments = [
  { id: "fake_asset#1", start_ms: 0, end_ms: 120_000 },
  { id: "fake_asset#2", start_ms: 120_000, end_ms: 300_000 },
  { id: "fake_asset#3", start_ms: 400_000, end_ms: 500_000 },
];

describe("assignMoments", () => {
  it("picks the moment each chunk overlaps most", () => {
    const chunks = [chunk(0, 90_000), chunk(100_000, 200_000), chunk(110_000, 150_000), chunk(290_000, 450_000)];
    expect(assignMoments(chunks, moments)).toEqual(["fake_asset#1", "fake_asset#2", "fake_asset#2", "fake_asset#3"]);
  });

  it("gives null to chunks without exact timing and to chunks between moments", () => {
    const header = { ...chunk(null, null, 0), kind: "header" as const };
    expect(assignMoments([header, chunk(null, null), chunk(310_000, 390_000)], moments)).toEqual([null, null, null]);
  });

  it("places a chunk with no length by the moment that contains it", () => {
    expect(assignMoments([chunk(130_000, 130_000), chunk(350_000, 350_000)], moments)).toEqual(["fake_asset#2", null]);
  });

  it("gives null to everything when there are no moments", () => {
    expect(assignMoments([chunk(0, 1000)], [])).toEqual([null]);
  });
});

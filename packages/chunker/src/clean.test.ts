import { describe, expect, it } from "vitest";
import { clean, sourceEnd, sourceStart } from "./clean.ts";

describe("clean", () => {
  it.each([
    ["[00:12:30] Fake Guest: hello", "Fake Guest: hello", 750_000],
    ["00:12:30 Fake Guest: hello", "Fake Guest: hello", 750_000],
    ["(12:30) hello", "hello", 750_000],
    ["12:30 - hello", "hello", 750_000],
    ["12:30 – hello", "hello", 750_000],
    ["[1:02:03.5] hello", "hello", 3_723_500],
    ["Fake Guest [00:00:07]: hello", "Fake Guest: hello", 7_000],
    ["Fake Guest (0:07): hello", "Fake Guest: hello", 7_000],
  ])("reads %j", (source, text, ms) => {
    const cleaned = clean(source);
    expect(cleaned.text).toBe(text);
    expect(cleaned.stamps.map((stamp) => stamp.ms)).toEqual([ms]);
  });

  it("removes timestamps in the middle of a line and remembers where", () => {
    const cleaned = clean("We raised [00:01:00] the fund in a week.");
    expect(cleaned.text).toBe("We raised the fund in a week.");
    expect(cleaned.stamps).toEqual([{ offset: "We raised ".length, ms: 60_000 }]);
  });

  it("leaves times that are not timestamps alone", () => {
    for (const text of ["We met at 12:30 for lunch.", "Ratio 3:2 is fine.", "Read John 3:16 and 12:30pm."]) {
      expect(clean(text)).toMatchObject({ text, stamps: [] });
    }
  });

  it("turns a name and time line into a label joined to the next line", () => {
    const cleaned = clean("Fake Guest  1:05\nHello there.\n\nHost Person  1:20\nHi.");
    expect(cleaned.text).toBe("Fake Guest: Hello there.\n\nHost Person: Hi.");
    expect(cleaned.stamps.map((s) => s.ms)).toEqual([65_000, 80_000]);
    expect([...cleaned.stampedLines]).toEqual([0, "Fake Guest: Hello there.\n\n".length]);
  });

  it("maps cleaned offsets back to the source", () => {
    const source = "[00:00:01] Hello.\r\n[00:00:02] Bye.";
    const cleaned = clean(source);
    expect(cleaned.text).toBe("Hello.\nBye.");
    const bye = cleaned.text.indexOf("Bye.");
    expect(source.slice(sourceStart(cleaned, bye), sourceEnd(cleaned, bye + 4))).toBe("Bye.");
    expect(sourceEnd(cleaned, cleaned.text.length)).toBe(source.length);
  });
});

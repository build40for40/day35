import { describe, expect, it } from "vitest";
import { embeddingText } from "./embedding.ts";

describe("embeddingText", () => {
  const chunk = { text: "And that's why we passed." };

  it("puts show, title and guest on the first line, then the summary and the passage", () => {
    expect(embeddingText(chunk, { show: "Test Show", title: "A fake episode", guest: "Fake Guest", summary: "Why they passed." })).toBe(
      "Test Show · A fake episode · Fake Guest\nWhy they passed.\nAnd that's why we passed.",
    );
  });

  it("leaves out empty parts", () => {
    expect(embeddingText(chunk, { show: null, title: "A fake episode", guest: "  ", summary: null })).toBe(
      "A fake episode\nAnd that's why we passed.",
    );
    expect(embeddingText(chunk, {})).toBe("And that's why we passed.");
  });
});

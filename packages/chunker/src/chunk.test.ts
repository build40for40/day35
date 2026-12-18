import { describe, expect, it } from "vitest";
import { chunkWork, OPENING_CHARS, PASSAGE_CHARS } from "./chunk.ts";
import type { Chunk, WorkInput } from "./types.ts";

const ENGLISH_LINES = [
  "So the first fund was tiny, and nobody returned our calls for a year.",
  "We met every founder in the building and most of them were building the same app.",
  "The trick was to write the memo before the first meeting, not after it.",
  "Honestly the best deals looked boring on paper, like a spreadsheet for plumbers.",
  "Then a pet food startup raised three rounds in a single summer.",
  "I still think about the one we passed on because the deck had a typo.",
];

const FRENCH_LINES = [
  "Alors le premier fonds était minuscule, et personne ne nous rappelait.",
  "On a rencontré tous les fondateurs du quartier, et ils faisaient tous la même appli.",
  "Le secret, c'est d'écrire le mémo avant le premier rendez-vous, pas après.",
  "Les meilleurs dossiers avaient l'air ennuyeux, comme un tableur pour plombiers.",
  "Ensuite une startup de croquettes a levé trois tours en un seul été !",
  "Je repense encore à celle qu'on a ratée à cause d'une faute dans le deck.",
];

function line(lines: string[], index: number): string {
  return lines[index % lines.length]!;
}

function clock(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return [h, m, s].map((part) => String(part).padStart(2, "0")).join(":");
}

function timedTranscript(turns: number): string {
  const speakers = ["Host Person", "Fake Guest"];
  return Array.from({ length: turns }, (_, i) => {
    const said = [line(ENGLISH_LINES, i), line(ENGLISH_LINES, i + 1), line(ENGLISH_LINES, i + 2)].join(" ");
    return `[${clock(i * 30)}] ${speakers[i % 2]}: ${said}`;
  }).join("\n\n");
}

function frenchTranscript(turns: number): string {
  const speakers = ["Animatrice", "Invité Factice"];
  return Array.from({ length: turns }, (_, i) => {
    const said = [line(FRENCH_LINES, i), line(FRENCH_LINES, i + 3)].join(" ");
    return `${speakers[i % 2]} : ${said}`;
  }).join("\n");
}

function article(sections: number): string {
  return Array.from({ length: sections }, (_, s) => {
    const paragraphs = Array.from({ length: 3 }, (_, p) =>
      [0, 1, 2, 3].map((k) => line(ENGLISH_LINES, s + p + k)).join(" "),
    );
    return [`## Lesson ${s + 1}`, ...paragraphs].join("\n\n");
  }).join("\n\n");
}

function work(text: string | null, overrides: Partial<WorkInput> = {}): WorkInput {
  return { show: "Test Show", title: "A fake episode", guest: "Fake Guest", language: "en", kind: "episode", text, ...overrides };
}

function passages(chunks: Chunk[]): Chunk[] {
  return chunks.filter((chunk) => chunk.kind === "passage");
}

function lastSentence(text: string): string {
  const parts = text.match(/[^.!?]+[.!?]+/g)!;
  return parts.at(-1)!.trim();
}

function expectWellFormed(chunks: Chunk[], source: string) {
  chunks.forEach((chunk, index) => {
    expect(chunk.ordinal).toBe(index);
    expect(chunk.charStart).toBeGreaterThanOrEqual(0);
    expect(chunk.charEnd).toBeLessThanOrEqual(source.length);
    expect(chunk.charStart).toBeLessThanOrEqual(chunk.charEnd);
    expect(chunk.position).toBeCloseTo(source.length === 0 ? 0 : chunk.charStart / source.length);
    expect(chunk.position).toBeGreaterThanOrEqual(0);
    expect(chunk.position).toBeLessThanOrEqual(1);
    if (chunk.timing === "exact") {
      expect(chunk.startMs).not.toBeNull();
      expect(chunk.endMs).toBeGreaterThanOrEqual(chunk.startMs!);
    } else {
      expect(chunk.startMs).toBeNull();
      expect(chunk.endMs).toBeNull();
    }
  });
  expect(chunks[0]!.kind).toBe("header");
  expect(chunks.slice(1).every((chunk) => chunk.kind === "passage")).toBe(true);
}

describe("chunkWork", () => {
  it("always starts with a header holding the title, show, guest and the opening", () => {
    const text = article(4);
    const [header] = chunkWork(work(text));

    expect(header!.kind).toBe("header");
    expect(header!.text.startsWith("A fake episode\nTest Show · Fake Guest\n\n## Lesson 1")).toBe(true);
    expect(header!.charStart).toBe(0);
    expect(header!.charEnd).toBeLessThanOrEqual(OPENING_CHARS + 1);
    expect(header!.position).toBe(0);
    expect(header!.timing).toBe("none");
  });

  it("gives the header alone when there is no text", () => {
    for (const text of [null, "", "   \n\n  "]) {
      const chunks = chunkWork(work(text, { guest: null, show: null }));
      expect(chunks).toEqual([
        {
          ordinal: 0,
          kind: "header",
          text: "A fake episode",
          charStart: 0,
          charEnd: 0,
          position: 0,
          timing: "none",
          startMs: null,
          endMs: null,
          speakers: [],
        },
      ]);
    }
  });

  it("keeps a short post in the header alone", () => {
    const post = "Fake Guest on why boring deals win. New episode out now, link in the comments.";
    const chunks = chunkWork(work(post, { kind: "post" }));

    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.text.endsWith(post)).toBe(true);
    expect(chunks[0]!.charEnd).toBe(post.length);
  });

  describe("a transcript with timestamps and speaker labels", () => {
    const text = timedTranscript(40);
    const chunks = chunkWork(work(text));
    const found = passages(chunks);

    it("packs whole speaker turns into passages of about 1,500 characters", () => {
      expectWellFormed(chunks, text);
      expect(found.length).toBeGreaterThan(5);
      for (const passage of found) expect(passage.text.length).toBeLessThanOrEqual(PASSAGE_CHARS + 400);
      expect(found.slice(0, -1).every((passage) => passage.text.length > PASSAGE_CHARS / 2)).toBe(true);
    });

    it("strips the timestamps but keeps the speaker names", () => {
      for (const passage of found) {
        expect(passage.text).not.toMatch(/\[\d\d:\d\d:\d\d\]/);
        expect(passage.text).toMatch(/^(Host Person|Fake Guest): /);
      }
      expect(found[0]!.speakers).toEqual(["Host Person", "Fake Guest"]);
    });

    it("reads exact times from the timestamps", () => {
      expect(found.every((passage) => passage.timing === "exact")).toBe(true);
      expect(found[0]!.startMs).toBe(0);
      found.slice(1).forEach((passage, i) => {
        expect(passage.startMs!).toBeGreaterThanOrEqual(found[i]!.startMs!);
        expect(passage.startMs! % 30_000).toBe(0);
      });
      expect(found.at(-1)!.endMs!).toBeGreaterThan(39 * 30_000);
    });

    it("starts each passage with the last sentence of the one before", () => {
      found.slice(1).forEach((passage, i) => {
        const previous = lastSentence(found[i]!.text);
        expect(passage.text).toContain(previous);
        expect(passage.text.indexOf(previous)).toBeLessThan(passage.text.indexOf(":") + 3);
      });
    });

    it("points every passage back at its place in the source", () => {
      for (const passage of found) {
        const source = text.slice(passage.charStart, passage.charEnd);
        const words = passage.text.replace(/^[^:]+: /, "").split(/\s+/).slice(0, 4).join(" ");
        expect(source).toContain(words);
      }
      expect(found.at(-1)!.charEnd).toBe(text.length);
    });
  });

  describe("a French transcript with speaker labels and no timestamps", () => {
    const text = frenchTranscript(30);
    const chunks = chunkWork(work(text, { language: "fr", show: "Le Test" }));
    const found = passages(chunks);

    it("splits on speaker turns and has no timing", () => {
      expectWellFormed(chunks, text);
      expect(found.length).toBeGreaterThan(2);
      for (const passage of found) {
        expect(passage.timing).toBe("none");
        expect(passage.text).toMatch(/^(Animatrice|Invité Factice) ?: /);
      }
      expect(found[0]!.speakers).toEqual(["Animatrice", "Invité Factice"]);
    });

    it("never cuts a sentence, the French exclamation mark included", () => {
      for (const passage of found) expect(passage.text).toMatch(/[.!]$/);
    });
  });

  describe("an English article with headings", () => {
    const text = article(6);
    const chunks = chunkWork(work(text, { kind: "post", guest: null }));
    const found = passages(chunks);

    it("starts a new passage at a heading and keeps the heading with its text", () => {
      expectWellFormed(chunks, text);
      const headed = found.filter((passage) => passage.text.includes("## Lesson"));
      expect(headed.length).toBe(6);
      for (const passage of headed) {
        expect(passage.text).toMatch(/^([^\n]+\n\n)?## Lesson \d+\n\n\S/);
      }
      expect(found.every((passage) => passage.timing === "none" && passage.speakers.length === 0)).toBe(true);
    });

    it("does not repeat a heading as the overlap", () => {
      found.slice(1).forEach((passage) => expect(passage.text.startsWith("## ")).toBe(false));
    });
  });

  it("packs plain French paragraphs and leaves abbreviations whole", () => {
    const paragraph = (i: number) =>
      `M. Dupont et Mme Martin ont lu le mémo p.ex. le lundi. ${line(FRENCH_LINES, i)} ${line(FRENCH_LINES, i + 1)} ${line(FRENCH_LINES, i + 2)}`;
    const text = Array.from({ length: 16 }, (_, i) => paragraph(i)).join("\n\n");
    const chunks = chunkWork(work(text, { language: "fr" }));
    const found = passages(chunks);

    expectWellFormed(chunks, text);
    expect(found.length).toBeGreaterThan(2);
    found.slice(1).forEach((passage) => {
      expect(passage.text.startsWith("M. ")).toBe(false);
      expect(passage.text.startsWith("Mme")).toBe(false);
    });
  });

  it("reads speaker turns from a name line followed by a time", () => {
    const text = Array.from(
      { length: 20 },
      (_, i) => `${i % 2 ? "Fake Guest" : "Host Person"}  ${Math.floor(i / 2)}:${String((i * 17) % 60).padStart(2, "0")}\n${line(ENGLISH_LINES, i)} ${line(ENGLISH_LINES, i + 2)}`,
    ).join("\n\n");
    const found = passages(chunkWork(work(text)));

    expect(found.length).toBeGreaterThan(1);
    expect(found[0]!.text.startsWith(`Host Person: ${line(ENGLISH_LINES, 0)}`)).toBe(true);
    expect(found[0]!.timing).toBe("exact");
    expect(found[0]!.startMs).toBe(0);
    expect(found.some((passage) => /\d:\d\d/.test(passage.text))).toBe(false);
  });

  it("reads parenthesised and dashed timestamps without speaker labels", () => {
    const text = Array.from({ length: 30 }, (_, i) => {
      const at = `${String(i).padStart(2, "0")}:${i % 2 ? "30" : "00"}`;
      return `${i % 3 ? `(${at})` : `${at} -`} ${line(ENGLISH_LINES, i)} ${line(ENGLISH_LINES, i + 1)}`;
    }).join("\n");
    const chunks = chunkWork(work(text));
    const found = passages(chunks);

    expectWellFormed(chunks, text);
    expect(found.every((passage) => passage.timing === "exact" && passage.speakers.length === 0)).toBe(true);
    expect(found[0]!.startMs).toBe(0);
    expect(found[1]!.startMs).toBeGreaterThan(0);
    expect(found.some((passage) => /\(\d\d:\d\d\)|\d\d:\d\d -/.test(passage.text))).toBe(false);
  });

  it("treats a lone timestamp as no timing", () => {
    const text = `[00:01:00] ${article(3)}`;
    const found = passages(chunkWork(work(text)));
    expect(found.every((passage) => passage.timing === "none")).toBe(true);
  });

  it("splits a single long paragraph with no punctuation between words", () => {
    const words = Array.from({ length: 1400 }, (_, i) => ["tableur", "plombier", "fondateur", "croquettes", "mémo"][i % 5]);
    const text = words.join(" ");
    const chunks = chunkWork(work(text, { language: "fr" }));
    const found = passages(chunks);

    expectWellFormed(chunks, text);
    expect(found.length).toBeGreaterThan(4);
    for (const passage of found) {
      expect(passage.text.length).toBeLessThanOrEqual(PASSAGE_CHARS + 300 + 1);
      expect(passage.text).toMatch(/^\p{L}.*\p{L}$/su);
    }
    found.slice(1).forEach((passage, i) => {
      expect(passage.charStart).toBeLessThan(found[i]!.charEnd);
      expect(found[i]!.text.slice(-300)).toContain(passage.text.split(" ").slice(0, 3).join(" "));
    });
    expect(found.at(-1)!.charEnd).toBe(text.length);
  });

  it("cuts text with no spaces at all at the limit", () => {
    const text = "x".repeat(4000);
    const found = passages(chunkWork(work(text)));

    expect(found.length).toBeGreaterThan(1);
    expect(found[0]!.text).toHaveLength(PASSAGE_CHARS);
    expect(found.at(-1)!.charEnd).toBe(4000);
  });
});

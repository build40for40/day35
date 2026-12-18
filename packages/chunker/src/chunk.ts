import { clean, sourceEnd, sourceStart, type Cleaned } from "./clean.ts";
import { capped, sentences, trim, type Range } from "./sentences.ts";
import { hasSpeakerLabels, speakerLabel } from "./speakers.ts";
import type { Chunk, WorkInput } from "./types.ts";

export const PASSAGE_CHARS = 1500;
export const OPENING_CHARS = 500;
const OVERLAP_CHARS = 300;
const HEADING_CHARS = 80;
const CHARS_PER_SECOND = 1500 / 90;

interface Unit {
  start: number;
  end: number;
  speaker: string | null;
  turnStart: number;
  heading: boolean;
}

interface Piece {
  start: number;
  end: number;
  unit: Unit;
}

function lines(text: string): Range[] {
  const found: Range[] = [];
  let start = 0;
  for (const match of text.matchAll(/\n/g)) {
    found.push([start, match.index]);
    start = match.index + 1;
  }
  found.push([start, text.length]);
  return found;
}

function units(cleaned: Cleaned, withSpeakers: boolean, timed: boolean): Unit[] {
  const { text } = cleaned;
  const found: Unit[] = [];
  let open: Unit | null = null;
  let speaker: string | null = null;
  let turnStart = 0;
  const close = () => {
    if (open) found.push(open);
    open = null;
  };

  for (const [lineStart, lineEnd] of lines(text)) {
    const range = trim(text, [lineStart, lineEnd]);
    if (!range) {
      close();
      continue;
    }
    const line = text.slice(...range);
    const label = withSpeakers ? speakerLabel(line) : null;
    if (label) {
      close();
      speaker = label;
      turnStart = range[0];
    } else if (cleaned.stampedLines.has(lineStart)) {
      close();
    }
    if (/^#{1,6}\s/.test(line)) {
      close();
      found.push({ start: range[0], end: range[1], speaker, turnStart, heading: true });
      continue;
    }
    if (open) (open as Unit).end = range[1];
    else open = { start: range[0], end: range[1], speaker, turnStart, heading: false };
  }
  close();

  if (!withSpeakers && !timed) {
    found.forEach((unit, index) => {
      const body = text.slice(unit.start, unit.end);
      const short = body.length <= HEADING_CHARS && !body.includes("\n");
      if (short && index < found.length - 1 && !/[.!?…:;,"'”»)]$/u.test(body)) unit.heading = true;
    });
  }
  return found;
}

function pack(text: string, all: Unit[], language: string): Piece[][] {
  const passages: Piece[][] = [];
  let current: Piece[] = [];
  let size = 0;
  const onlyHeadings = () => current.every((piece) => piece.unit.heading);
  const flush = () => {
    if (current.length > 0) passages.push(current);
    current = [];
    size = 0;
  };
  const add = (piece: Piece) => {
    current.push(piece);
    size += piece.end - piece.start + 1;
  };

  for (const unit of all) {
    const length = unit.end - unit.start;
    if (unit.heading && !onlyHeadings()) flush();
    if (size + length <= PASSAGE_CHARS) {
      for (const [start, end] of sentences(text, [unit.start, unit.end], language, PASSAGE_CHARS)) add({ start, end, unit });
      continue;
    }
    if (length <= PASSAGE_CHARS && !onlyHeadings()) flush();
    for (const [start, end] of sentences(text, [unit.start, unit.end], language, PASSAGE_CHARS)) {
      if (size > 0 && size + end - start > PASSAGE_CHARS && !onlyHeadings()) flush();
      add({ start, end, unit });
    }
  }
  flush();
  return passages;
}

function overlap(text: string, previous: Piece[]): Piece | null {
  const last = previous.at(-1)!;
  if (last.unit.heading) return null;
  if (last.end - last.start <= OVERLAP_CHARS) return last;
  const tail = capped(text, [last.start, last.end], OVERLAP_CHARS).at(-1)!;
  return { start: tail[0], end: tail[1], unit: last.unit };
}

function tidy(text: string): string {
  return text
    .replace(/[ \t\u00a0\u202f]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function timing(cleaned: Cleaned, start: number, end: number): Pick<Chunk, "timing" | "startMs" | "endMs"> {
  const { stamps } = cleaned;
  const none = { timing: "none", startMs: null, endMs: null } as const;
  if (stamps.length < 2) return none;

  const governing = stamps.findLast((s) => s.offset <= start) ?? stamps.find((s) => s.offset < end);
  if (!governing) return none;

  const next = stamps.find((s) => s.offset >= end);
  let endMs: number;
  if (next) {
    endMs = next.ms;
  } else {
    const last = stamps.findLast((s) => s.offset < end)!;
    endMs = last.ms + Math.round(((end - Math.max(last.offset, start)) / CHARS_PER_SECOND) * 1000);
  }
  return { timing: "exact", startMs: governing.ms, endMs: Math.max(endMs, governing.ms) };
}

function position(cleaned: Cleaned, charStart: number): number {
  return cleaned.sourceLength === 0 ? 0 : Math.min(1, charStart / cleaned.sourceLength);
}

function header(input: WorkInput, cleaned: Cleaned, body: Range | null): Chunk {
  let opening = "";
  let charEnd = 0;
  if (body) {
    const [start] = body;
    const [first] = capped(cleaned.text, body, OPENING_CHARS);
    opening = tidy(cleaned.text.slice(start, first![1]));
    charEnd = sourceEnd(cleaned, first![1]);
  }
  const byline = [input.show, input.guest].map((part) => part?.trim()).filter(Boolean).join(" · ");
  const top = [input.title.trim(), byline].filter(Boolean).join("\n");
  return {
    ordinal: 0,
    kind: "header",
    text: [top, opening].filter(Boolean).join("\n\n"),
    charStart: 0,
    charEnd,
    position: 0,
    timing: "none",
    startMs: null,
    endMs: null,
    speakers: [],
  };
}

function passage(cleaned: Cleaned, pieces: Piece[], ordinal: number): Chunk {
  const first = pieces[0]!;
  const start = first.start;
  const end = pieces.at(-1)!.end;
  const label = first.unit.speaker !== null && start > first.unit.turnStart ? `${first.unit.speaker}: ` : "";
  const speakers = [...new Set(pieces.map((piece) => piece.unit.speaker).filter((name) => name !== null))];
  const charStart = sourceStart(cleaned, start);
  return {
    ordinal,
    kind: "passage",
    text: label + tidy(cleaned.text.slice(start, end)),
    charStart,
    charEnd: sourceEnd(cleaned, end),
    position: position(cleaned, charStart),
    ...timing(cleaned, start, end),
    speakers,
  };
}

/**
 * A header chunk, then passages of about 1,500 characters that never break a sentence unless it has no end
 * within that length. Each passage after the first starts with the last sentence of the one before.
 */
export function chunkWork(input: WorkInput): Chunk[] {
  const cleaned = clean(input.text ?? "");
  const body = trim(cleaned.text, [0, cleaned.text.length]);
  const chunks = [header(input, cleaned, body)];
  if (!body || body[1] - body[0] <= OPENING_CHARS) return chunks;

  const withSpeakers = hasSpeakerLabels(lines(cleaned.text).map((range) => cleaned.text.slice(...range)));
  const timed = cleaned.stamps.length >= 2;
  const passages = pack(cleaned.text, units(cleaned, withSpeakers, timed), input.language);

  passages.forEach((pieces, index) => {
    const repeated = index > 0 ? overlap(cleaned.text, passages[index - 1]!) : null;
    chunks.push(passage(cleaned, repeated ? [repeated, ...pieces] : pieces, index + 1));
  });
  return chunks;
}

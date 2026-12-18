import { NAME } from "./speakers.ts";

export interface Stamp {
  /** Offset in the cleaned text where the timestamp was removed. */
  offset: number;
  ms: number;
}

export interface Cleaned {
  text: string;
  /** `origin[i]` is the offset in the source of `text[i]`. */
  origin: number[];
  sourceLength: number;
  stamps: Stamp[];
  /** Cleaned offsets of the lines that began with a timestamp. */
  stampedLines: Set<number>;
}

const TIME = String.raw`\d{1,2}(?::[0-5]\d){1,2}(?:[.,]\d{1,3})?`;
const HOURS = String.raw`\d{1,2}:[0-5]\d:[0-5]\d(?:[.,]\d{1,3})?`;
const ENCLOSED = String.raw`\[[ \t]*(${TIME})[ \t]*\]|\([ \t]*(${TIME})[ \t]*\)`;

const LEADING = new RegExp(String.raw`^[ \t]*(?:${ENCLOSED}|(${TIME})[ \t]*[-–—](?=[ \t]|$)|(${HOURS})(?=[ \t]|$))[ \t]*`);
const INLINE = new RegExp(ENCLOSED, "g");
const NAME_THEN_TIME = new RegExp(String.raw`^[ \t]*(${NAME})[ \t]+(?:${ENCLOSED}|(${TIME}))[ \t]*$`, "u");
const CLOSES_PHRASE = /[:.,;!?)\]]/;

function toMs(time: string): number {
  const [clock, fraction = ""] = time.split(/[.,]/);
  const parts = clock!.split(":").map(Number);
  const seconds = parts.reduce((total, part) => total * 60 + part, 0);
  return seconds * 1000 + Math.round(Number(`0.${fraction || "0"}`) * 1000);
}

function firstGroup(match: RegExpExecArray, from: number): string {
  return match.slice(from).find((group) => group !== undefined)!;
}

/**
 * Removes timestamps, records where they were, and keeps a map back to the source offsets.
 * A line holding only a name and a time becomes a `Name:` label joined to the line after it.
 */
export function clean(source: string): Cleaned {
  const chars: string[] = [];
  const origin: number[] = [];
  const stamps: Stamp[] = [];
  const stampedLines = new Set<number>();

  const emit = (text: string, at: number, mapped = true) => {
    for (let i = 0; i < text.length; i++) {
      chars.push(text[i]!);
      origin.push(mapped ? at + i : at);
    }
  };
  const stamp = (ms: number) => stamps.push({ offset: chars.length, ms });

  let lineStart = 0;
  for (;;) {
    const newline = source.indexOf("\n", lineStart);
    const lineBreak = newline === -1 ? source.length : newline;
    const lineEnd = lineBreak > lineStart && source[lineBreak - 1] === "\r" ? lineBreak - 1 : lineBreak;
    const line = source.slice(lineStart, lineEnd);

    const header = NAME_THEN_TIME.exec(line);
    if (header) {
      const name = header[1]!;
      const nameAt = lineStart + line.indexOf(name);
      stampedLines.add(chars.length);
      stamp(toMs(firstGroup(header, 2)));
      emit(name, nameAt);
      emit(": ", nameAt + name.length - 1, false);
    } else {
      let i = 0;
      const leading = LEADING.exec(line);
      if (leading) {
        stampedLines.add(chars.length);
        stamp(toMs(firstGroup(leading, 1)));
        i = leading[0].length;
      }
      INLINE.lastIndex = i;
      for (let match = INLINE.exec(line); match; match = INLINE.exec(line)) {
        let before = match.index;
        let after = before + match[0].length;
        const gap = /^[ \t]*/.exec(line.slice(after))![0].length;
        const next = line[after + gap];
        if (next === undefined || CLOSES_PHRASE.test(next)) {
          while (before > i && /[ \t]/.test(line[before - 1]!)) before--;
        } else {
          after += gap;
        }
        emit(line.slice(i, before), lineStart + i);
        stamp(toMs(firstGroup(match, 1)));
        i = after;
      }
      emit(line.slice(i), lineStart + i);
    }

    if (newline === -1) break;
    if (!header) emit("\n", newline);
    lineStart = newline + 1;
  }

  return { text: chars.join(""), origin, sourceLength: source.length, stamps, stampedLines };
}

export function sourceStart(cleaned: Cleaned, offset: number): number {
  return cleaned.origin[offset] ?? cleaned.sourceLength;
}

export function sourceEnd(cleaned: Cleaned, offset: number): number {
  return offset === 0 ? 0 : cleaned.origin[offset - 1]! + 1;
}

export type Range = [start: number, end: number];

const ENGLISH = ["mr", "mrs", "ms", "dr", "prof", "st", "jr", "sr", "vs", "etc", "e.g", "i.e", "inc", "ltd", "co", "corp", "no", "approx", "fig"];
const FRENCH = ["m", "mme", "mlle", "mm", "dr", "pr", "me", "st", "ste", "etc", "cf", "ex", "p.ex", "env", "av", "apr", "j.-c", "vol", "fig", "n°"];

const ABBREVIATIONS: Record<string, Set<string>> = {
  en: new Set(ENGLISH),
  fr: new Set(FRENCH),
};
const EVERY_ABBREVIATION = new Set([...ENGLISH, ...FRENCH]);

const SENTENCE_END = /[.!?…]+(?:[ \u00a0\u202f]*»|["'”’)\]])*(?=\s|$)/gu;

function abbreviationsFor(language: string): Set<string> {
  return ABBREVIATIONS[language] ?? EVERY_ABBREVIATION;
}

function endsAbbreviation(text: string, period: number, abbreviations: Set<string>): boolean {
  let start = period;
  while (start > 0 && /[\p{L}.°\-]/u.test(text[start - 1]!)) start--;
  const word = text.slice(start, period);
  if (/^\p{Lu}$/u.test(word)) return true;
  return abbreviations.has(word.toLowerCase());
}

function nextStartsLowercase(text: string, from: number, end: number): boolean {
  const next = /\S/.exec(text.slice(from, end));
  return next !== null && /\p{Ll}/u.test(next[0]);
}

export function trim(text: string, [start, end]: Range): Range | null {
  while (start < end && /\s/.test(text[start]!)) start++;
  while (end > start && /\s/.test(text[end - 1]!)) end--;
  return end > start ? [start, end] : null;
}

/** Sentence ranges inside `[start, end)` of `text`, never longer than `max`. */
export function sentences(text: string, [start, end]: Range, language: string, max: number): Range[] {
  const abbreviations = abbreviationsFor(language);
  const found: Range[] = [];
  let current = start;

  SENTENCE_END.lastIndex = start;
  for (let match = SENTENCE_END.exec(text); match && match.index < end; match = SENTENCE_END.exec(text)) {
    const stop = match.index + match[0].length;
    if (stop > end) break;
    if (match[0].startsWith(".") && !match[0].startsWith("..") && endsAbbreviation(text, match.index, abbreviations)) continue;
    if (nextStartsLowercase(text, stop, end)) continue;
    const range = trim(text, [current, stop]);
    if (range) found.push(range);
    current = stop;
  }
  const rest = trim(text, [current, end]);
  if (rest) found.push(rest);

  return found.flatMap((range) => capped(text, range, max));
}

/** Splits a range longer than `max` at the last space before the limit, or exactly at it when there is none. */
export function capped(text: string, [start, end]: Range, max: number): Range[] {
  const pieces: Range[] = [];
  while (end - start > max) {
    let cut = start + max;
    const space = text.slice(start + Math.floor(max / 2), cut).search(/\s\S*$/);
    if (space !== -1) cut = start + Math.floor(max / 2) + space;
    else if (/[\ud800-\udbff]/.test(text[cut - 1]!)) cut--;
    const piece = trim(text, [start, cut]);
    if (piece) pieces.push(piece);
    start = cut;
    while (start < end && /\s/.test(text[start]!)) start++;
  }
  const rest = trim(text, [start, end]);
  if (rest) pieces.push(rest);
  return pieces;
}

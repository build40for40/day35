const FIRST_WORD = String.raw`\p{Lu}[\p{L}\p{M}\d'’.\-]*`;
const OTHER_WORD = String.raw`[\p{Lu}\d][\p{L}\p{M}\d'’.\-]*`;
const PARTICLE = String.raw`(?:de|du|des|la|le|van|von|der|den|da|di|del|dos|bin|ben)`;

export const NAME = String.raw`${FIRST_WORD}(?:[ \t]+(?:${OTHER_WORD}|${PARTICLE})){0,3}`;

const LABEL = new RegExp(String.raw`^[ \t]*(${NAME})[ \t\u00a0\u202f]?:(?=\s|$)`, "u");

const MAX_NAME = 40;

const NOT_SPEAKERS = new Set([
  "note",
  "nb",
  "n.b.",
  "ps",
  "p.s.",
  "warning",
  "update",
  "edit",
  "source",
  "sources",
  "disclaimer",
  "summary",
  "remarque",
  "attention",
  "avertissement",
]);

export function speakerLabel(line: string): string | null {
  const name = LABEL.exec(line)?.[1];
  if (!name || name.length > MAX_NAME || NOT_SPEAKERS.has(name.toLowerCase())) return null;
  return name;
}

/** A text has speaker labels when at least two lines carry one and they name at least two people. */
export function hasSpeakerLabels(lines: readonly string[]): boolean {
  const names = lines.map(speakerLabel).filter((name) => name !== null);
  return names.length >= 2 && new Set(names).size >= 2;
}

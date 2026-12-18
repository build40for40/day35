export interface WorkInput {
  show: string | null;
  title: string;
  guest?: string | null;
  /** The contract's language: `en`, `fr` or `other`. Picks the abbreviations that don't end a sentence. */
  language: string;
  kind: string;
  /** Null or empty gives the header chunk alone. */
  text: string | null;
}

export interface Chunk {
  ordinal: number;
  kind: "header" | "passage";
  text: string;
  /** Offsets into the input `text`, end exclusive. */
  charStart: number;
  charEnd: number;
  /** `charStart / text.length`, from 0 to 1. */
  position: number;
  timing: "exact" | "none";
  startMs: number | null;
  endMs: number | null;
  speakers: string[];
}

export interface MomentSpan {
  id: string;
  start_ms: number;
  end_ms: number;
}

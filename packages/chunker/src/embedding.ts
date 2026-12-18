import type { Chunk } from "./types.ts";

export interface EmbeddingContext {
  show?: string | null;
  title?: string | null;
  guest?: string | null;
  summary?: string | null;
}

/** `"{show} · {title} · {guest}\n{summary}\n{passage}"`, leaving out empty parts. */
export function embeddingText(chunk: Pick<Chunk, "text">, { show, title, guest, summary }: EmbeddingContext): string {
  const context = [show, title, guest].map((part) => part?.trim()).filter(Boolean).join(" · ");
  return [context, summary?.trim(), chunk.text.trim()].filter(Boolean).join("\n");
}

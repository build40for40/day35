# @day35/chunker

Splits a work's text into the chunks search returns, as described under "Chunking" in [`docs/architecture.md`](../../docs/architecture.md). Pure TypeScript with no I/O and no dependencies, so it runs in a Worker. The tests run in workerd.

```ts
import { assignMoments, chunkWork, embeddingText, textHash } from "@day35/chunker";

const chunks = chunkWork({ show, title, guest, language, kind, text });
const momentIds = assignMoments(chunks, moments); // one id or null per chunk, in order
const input = embeddingText(chunks[1], { show, title, guest, summary });
const hash = await textHash(text);
```

## What `chunkWork` gives

- **A header first, always:** the title, then show and guest, then the opening 500 characters of the text. Null or empty text gives the header alone, and so does text short enough to fit in the header.
- **Passages of about 1,500 characters**, packed from whole speaker turns when the text has `Name:` labels (at least two lines naming at least two people), otherwise from paragraphs, with a new passage at every heading. A turn or paragraph longer than that splits at sentence ends. Only a run of 1,500 characters with no sentence end is cut at a space, or exactly at the limit when there is no space either.
- **One sentence of overlap:** each passage after the first starts with the last sentence of the one before (its last 300 characters when that sentence is longer). Passages that start mid-turn get the speaker's label back.
- **Timestamps** in the forms `[00:12:30]`, `00:12:30`, `(12:30)`, `12:30 -` and a name line followed by a time are removed from the text. With two or more of them, passages get `timing: "exact"` with `startMs` from the timestamp in force where the passage starts and `endMs` from the next timestamp after it ends. The last passage has no next timestamp, so its end is estimated at 1,500 characters per 90 seconds from the last one. With fewer than two, every chunk has `timing: "none"`.
- **Offsets into the input text:** `charStart` and `charEnd` (end exclusive) point at the passage in the text as given, timestamps included, and `position` is `charStart / text.length`. Overlapping passages overlap in their offsets too.

`assignMoments` takes moments with an `id`, which the contract's moments don't have: the store gives them one (`<asset_id>#<ordinal>`).

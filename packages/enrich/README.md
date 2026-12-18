# @day35/enrich

The model calls the content store's ingest pipeline and search make, behind injectable clients so tests never touch the network. See "Search", "Summaries and topics on every chunk" and "Matching platform copies into works" in `docs/architecture.md`.

| Export | Does |
| --- | --- |
| `createVoyage({ apiKey, fetch? })` | Returns `embed(texts, inputType)` (`voyage-4`, 1024 dimensions, batched, retries 429s and 5xx with backoff) and `rerank(query, documents, topK)` (`rerank-3`, best first). |
| `createTypeSafe({ apiKey, fetch? })` | A TypeSafe client (`Judge`) for the two functions below. |
| `tagChunkTopics(judge, passage, topics)` | One Noul per tenant topic in one request. Returns every score and the `kept` topics: at most two scoring 0.7 or more. |
| `matchCandidates(asset, others)` | The assets worth judging: same kind family, published within 14 days, or same show and episode number. |
| `judgeMatch(judge, first, second)` | `same_content`, `same_guest` and `clip_of` for one pair, in one request. |
| `decideMatch(scores)` | The decision table: `linked`, `review` or `separate`, and `clip: true` when the shorter one's work gets `parent_work_id`. `clipOrder(a, b)` says which is the clip. |
| `createAnthropic({ apiKey, fetch? })`, `summariseChunks(client, work, chunks)` | One `claude-haiku-5-5` call per work, returning a one or two sentence summary per chunk ordinal in the chunk's language. |

Every TypeSafe question and threshold lives in `src/questions.ts`.

## Probe

`scripts/probe.ts` calls each provider on fake English and French text and prints scores, skipping any provider whose key isn't set:

```bash
VOYAGE_API_KEY=... TYPESAFE_API_KEY=... ANTHROPIC_API_KEY=... pnpm --filter @day35/enrich probe
```

# Architecture

> **Proposal, Day 35.** It sits beside [ontology.md](ontology.md), the extraction contract (version 0.2): that file says what a record looks like, this one says where records live, how agents find them and where the seams are. Samira owns the database structure and the ontology, so the tables below are a suggestion for her to react to.

## Summary

| Area | Proposal | Status |
| --- | --- | --- |
| Storage | One new D1 database, `day35`, with `tenant_id` on every row | Agreed in principle |
| Auth | WorkOS AuthKit on the shared app, one WorkOS organization per tenant | Decided |
| Getting content in | Contract records (JSON Lines) posted to `POST /import`, from a one-time export or a sync bridge. Assets keep their remote URLs. | Proposal |
| Files | Hosting and transcribing files ourselves | Nice to have |
| Processing | A Cloudflare Queue between import and chunking, embedding and indexing | Proposal |
| Search | Workers AI `bge-m3` embeddings, Vectorize and D1 FTS5, fused in our own code | Proposal |
| Agents | Typed tools generated from `packages/ontology`, never raw SQL | Proposal |
| Social accounts | Unipile, after the MVP | Later |

## Storage: D1 or Durable Objects

**D1, for:**
- The team already runs it everywhere: migrations, `wrangler d1 execute`, the `admin` dashboard.
- Queries across tenants are one `SELECT`, which helps admin views and debugging on stream.
- FTS5 full-text search is built in.

**D1, against:**
- Tenant isolation is only a `tenant_id` filter, so one missing `WHERE` leaks a tenant's brain.
- One schema for everyone.
- One primary and a 10 GB cap. Fine for an MVP, a ceiling later.

**Durable Objects (one SQLite DO per tenant), for:**
- Hard isolation: each tenant's brain is its own database.
- Compute next to the data. The Agents SDK is built on DOs, and alarms suit scheduled plays like Rerun or "LP not contacted lately".
- 10 GB per tenant and horizontal scale with no work.

**Durable Objects, against:**
- No query across tenants without fanning out or keeping a separate index.
- Migrations run per object when it wakes, so we need a versioned migration runner.
- Harder to inspect live, and a new pattern for the team.

**Why D1.** The headline DO advantage, a schema per tenant, doesn't apply: the ontology is one versioned contract in code (`packages/ontology`), and what varies by tenant (topics, shows) is data. With that settled, D1 wins on build speed, visibility and familiarity. Every query goes through one module that takes `tenant_id` as a required argument. If we later want an agent per tenant with alarms, it becomes an Agents SDK DO keyed by tenant that reads and writes D1, and the data stays where it is.

## Auth

- **AuthKit** on the shared 40 for 40 application. Add `https://build40for40.com/day35/api/auth/callback` as a redirect URI and `https://build40for40.com` as an origin on the client.
- **Tenant = WorkOS organization.** Signing up creates an organization and makes the user its admin, so inviting a producer or contractor later costs nothing. `tenant_id` is the organization id from the session.
- **Sessions** live in a sealed cookie set by the API Worker.
- **Machine credentials** for bridges and agents: tenant-scoped API keys, stored hashed in D1 (or WorkOS's own API keys if they fit). A key resolves to a tenant the same way a session does.

## Getting content in

Most content already exists in the tenant's CMS, published on platforms with public URLs. We bring in the records, not the files.

- **The contract is the bridge format.** A tenant sends JSON Lines of `asset` and `audience_member` records exactly as [ontology.md](ontology.md) defines them. The Worker validates them with the same `@day35/ontology` package the extraction agent uses, so a bridge that passes the CLI checker passes the API.
- **Two ways in, one endpoint:**
  - **One-time export:** the extraction agent produces a JSONL file from the CMS, and we post it to `POST /import` in batches.
  - **Sync bridge:** the tenant's own system posts records to `POST /import` whenever they change. Records upsert on their contract `id`, so resending is safe.
- **Remote URLs are canonical.** An asset's `url` points at YouTube, Spotify, LinkedIn and so on. We don't download or host the media.
- **Text comes from the record.** The contract's `text` field (transcript or body) is what we chunk and search. An asset with no `text` is still searchable through its title, guest, mentions and keywords.
- **Nice to have:** uploading files to R2 and transcribing audio with Workers AI Whisper, for raw recordings that never reached the CMS or transcripts the CMS doesn't have.

The store computes what the contract leaves to it: `rank_percentile` and `top_decile`, which platform copies are the same piece of content (a **work**), which mentioned names match audience members, and the chunks and embeddings.

```mermaid
flowchart LR
  subgraph In[Tenant side]
    X[One-time export via the extraction agent]
    B[Sync bridge from their CMS]
  end
  X --> I[POST /import: validate with @day35/ontology, upsert]
  B --> I
  I --> D1[(D1)]
  I --> Q[(ingest queue)]
  Q --> W[group into works, resolve mentions] --> C[chunk] --> E[embed with bge-m3]
  C --> D1
  E --> V[(Vectorize, namespace per tenant)]
  D1 --> F[FTS5]
  F --> S[hybrid search]
  V --> S
  D1 --> S
  S --> T[agent tools]
```

## Tables

All in D1, all with `tenant_id`, all behind the one data module. Array fields the contract defines but nothing joins on stay as JSON columns, and D1's `json_each` can still filter them.

### Tenancy

| Table | Columns |
| --- | --- |
| `tenants` | `id` (WorkOS organization id), `name`, `created_at` |
| `api_keys` | `id`, `tenant_id`, `name`, `key_hash`, `created_at`, `last_used_at`, `revoked_at` |

### Vocabulary

| Table | Columns |
| --- | --- |
| `topics` | `id` (the contract's slug, for example `fundraising`), `tenant_id`, `label_en`, `label_fr`, `belongs`, `not_belongs` (nullable), `status` (`active` or `suggested`), `created_at`. This is the contract's topic record, so a tenant's list can be loaded as is. The `belongs` and `not_belongs` lines go into the extraction and tagging agents' prompts. Accepted `topic_suggestions` become rows here. OVNI's 26 starter topics live in `packages/ontology/src/topics.ts` and seed the first tenant. |
| `shows` | `id` (slug), `tenant_id`, `label`, `language`. The values `asset.show` may take. OVNI's starter ids are `fault_lines`, `ovnis`, `other`. |
| `relationships` | `id` (slug), `tenant_id`, `label`. The values `relationship_to_ovni` may take. A tenant's own list replaces OVNI's, and the validator takes both lists. |

### Content

| Table | Columns |
| --- | --- |
| `works` | `id`, `tenant_id`, `kind`, `show`, `episode_number`, `title`, `language`, `text_hash`, `parent_work_id`. One piece of content across every platform it's on. Computed by the store. |
| `assets` | The contract's Asset record, one row per item per platform. Primary key (`tenant_id`, `id`). Adds `work_id`. Columns for everything we filter or sort on: `kind`, `show`, `episode_number`, `language`, `platform`, `url`, `title`, `published_at`, `parent_id`, `guest`, `timeliness`, `tagged_by`, `tag_confidence`, `needs_review`, the latest metrics, `metrics_updated_at`, `rank_percentile`, `top_decile`. JSON columns: `keywords`, `topic_suggestions`, `missing_derivatives`, `audience_segments`. The contract's `moments` are not a column: they load into `asset_moments`. Plus `text`, `contract_version` and `updated_at`. |
| `asset_topics` | `tenant_id`, `asset_id`, `topic_id` |
| `asset_moments` | `id`, `tenant_id`, `asset_id`, `ordinal`, `start_ms`, `end_ms`, `summary`, `clip_worthy`. The contract's moments: timed stretches of an episode, in order, with no overlap. |
| `moment_topics` | `tenant_id`, `moment_id`, `topic_id`, `confidence`. At most two per moment. |
| `asset_mentions` | `tenant_id`, `asset_id`, `name`, `type` (`person` or `company`), `role` (`guest` or `mentioned`), `audience_member_id` (null until resolved) |
| `metric_snapshots` | `tenant_id`, `asset_id`, `captured_at`, one nullable column per contract metric. Never overwritten. |
| `chunks` | `id`, `tenant_id`, `work_id`, `ordinal`, `kind` (`header` or `passage`), `text`, `start_ms`, `end_ms`, `speakers` (JSON), `moment_id` (nullable), `embedded_at`. A passage chunk gets the `moment_id` of the moment its time range falls in and inherits that moment's topics, so the keyword side of search can filter by topic through `moment_topics`. The vector side has no topic filter yet, because Vectorize metadata would need an array index. Chunks from a text with no timestamps have no moment. |
| `chunks_fts` | FTS5 over `chunks.text`, tokenizer `unicode61 remove_diacritics 2` so "réseau" matches "reseau" |

### Audience

| Table | Columns |
| --- | --- |
| `audience_members` | The contract's Audience member record. Primary key (`tenant_id`, `id`). Columns for the common fields: `name`, `linkedin_url`, `segment`, `status`, `role`, `organisation`, `city`, `country`, `preferred_channel`, `last_contacted_at`, `can_amplify`, `consent`. JSON: `languages`, `relationship_to_ovni`, `owned_channels`, and `segment_fields` for the per-segment keys. Plus `card_text`, `card_embedded_at`, `contract_version`, `updated_at`. |
| `audience_topics` | `tenant_id`, `audience_member_id`, `topic_id`, `source` (`declared` from the record, or `inferred` from engagement), `weight` |
| `audience_fts` | FTS5 over role, organisation and the text in `segment_fields` |

### Later, with Unipile

| Table | Columns |
| --- | --- |
| `engagements` | `id`, `tenant_id`, `asset_id`, `audience_member_id`, `kind` (reaction, comment, share, reply), `occurred_at` |
| `events` | `id`, `tenant_id`, `type`, `asset_id`, `audience_member_id`, `actor`, `payload` (JSON), `occurred_at`. A log of contacts and sends. |

### Vectorize

One index, `day35`, 1024 dimensions with cosine similarity to match `bge-m3`, one namespace per tenant. Vector ids are `c:<chunk id>` and `m:<audience member id>`. Metadata indexes, created before the first insert: `type`, `show`, `kind`, `language`, `timeliness`, `published_at`.

## Chunking

A chunk is the unit search returns, so it should be one self-contained moment: something you could quote, clip or repost. Chunks hang off the **work**, so the YouTube and Spotify copies of an episode share one set and search doesn't return the same passage twice.

1. **A header chunk for every work, always.** Title, show, episode number, guest, companies, keywords, and the first 500 characters of `text`. Every asset is findable even when `text` is null, which will be common for CMS records.
2. **Passages from `text`, by shape:**
   - **Transcript with timestamps or speaker labels** (`[00:12:30]`, `Name:` at the start of lines): pack whole speaker turns up to about 1,500 characters, which is roughly 90 seconds of speech. Split a longer turn at sentence ends. Keep `start_ms`, `end_ms` and the speakers.
   - **Plain long text** (a transcript without timestamps, a newsletter, PDF text): split on headings and blank lines, then pack paragraphs up to about 1,500 characters.
   - **Short text** (a post, a carousel caption): one passage, or the header alone if it already holds it all.
   - Each passage repeats the previous passage's last sentence, so a thought cut at a boundary survives in one of them.
3. **Embed with context.** Embed `"{show} · {title} · {guest}\n{passage}"`, so a passage like "and that's why we passed" is still findable by who and what. Store and full-text index the passage alone.
4. **Why about 1,500 characters:** small enough that a hit points at a moment, big enough to hold a whole thought, and about 400 tokens in English or French, under the 512 token input of any reranker we add. `bge-m3` takes far longer input, so the limit is about precision, not the model.
5. **Re-chunk when a work's `text_hash` changes,** deleting its old vectors by id first. Rerunning is always safe.
6. **Later: chapters.** An LLM pass marks where the topic changes in a transcript. Chapters become clip candidates with their own summary chunk, and passages pack within a chapter.

Timestamps only exist if the CMS transcript has them. The contract's `text` is a plain string, so clip finding by time depends on what the CMS holds (see Open).

## Search on Cloudflare

Cloudflare has the pieces. What it doesn't do is fuse D1 keyword results with Vectorize results for us, and that part is about 30 lines of our own code.

| Piece | Cloudflare product | Notes |
| --- | --- | --- |
| Embeddings | Workers AI `@cf/baai/bge-m3` | Multilingual, 1024 dimensions. Fault Lines is English and OVNIs is French, so an English-only model is out. |
| Vector index | Vectorize | See Tables. Dimensions are fixed at creation, so changing model means re-embedding. |
| Keyword index | D1 FTS5 | BM25 ranking through `bm25()`. Catches proper nouns that embeddings miss. |
| Reranker | Workers AI `@cf/baai/bge-reranker-base` exists | Not used at first: it's trained mainly on English and Chinese, and half our content is French. If fused results are weak, rerank the top 20 with a small Claude model instead. |

### Content search

1. Embed the query with `bge-m3`.
2. In parallel: Vectorize `query` in the tenant's namespace with the metadata filter, top 50, and FTS5 `MATCH` in D1 with the same filters as SQL, top 50.
3. Fuse with reciprocal rank fusion: each chunk scores the sum of `1 / (60 + rank)` over the lists it appears in.
4. Load the chunks, their works and the works' assets (every platform URL) from D1, and return them with scores and timestamps.

### Finding amplifiers

1. **Candidates** from four sources, merged:
   - the work's header chunk against the audience member cards in Vectorize
   - members whose topics overlap the asset's topics
   - members whose `segment` is in the asset's `audience_segments`
   - guests and people mentioned in the work, once resolved to audience members
2. **Drop** anyone whose `consent` is `opted_out`, and anyone who shares no language with the asset.
3. **Score** each one: semantic similarity, topic overlap, `can_amplify` and the reach of `owned_channels`, and a contact gap that favours people not contacted lately without picking anyone gone cold.
4. **Return** the ranked members, each with its reasons ("runs a 4,000 reader newsletter on climate, not contacted in 45 days") and preferred channel.

This is ordinary SQL plus arithmetic in the Worker, so it stays easy to tune.

### The managed alternative

[Cloudflare AI Search](https://developers.cloudflare.com/ai-search/configuration/indexing/hybrid-search/) does BM25 plus vector with RRF and optional reranking out of the box, and supports an [instance per tenant](https://developers.cloudflare.com/ai-search/how-to/multitenancy/). Not the first choice because:
- it allows only 5 custom metadata fields per instance
- it indexes from its own data source asynchronously, so D1 and the index can drift
- finding amplifiers needs our own structured scoring anyway

If the DIY pipeline drags on the day, swap content search over to it and keep amplifier search in D1.

## Seams

Everything is under `/day35/api`, and every request resolves to one tenant from the session cookie or an API key before it touches data.

### 1. Identity

| Route | Does |
| --- | --- |
| `GET /auth/login` | Redirects to AuthKit |
| `GET /auth/callback` | Exchanges the code, creates the organization on first sign-up, sets the session cookie |
| `POST /auth/logout` | Clears the session |
| `GET /me` | The user, their tenant and role |
| `POST /keys`, `DELETE /keys/:id` | Tenant-scoped API keys for bridges and agents |

### 2. Bridge in

| Route | Does |
| --- | --- |
| `POST /import` | JSON Lines of contract records, up to 500 a request. Validates each with `@day35/ontology`, upserts the valid ones on `id`, queues them, and answers with the checker's report: written, rejected (line and field) and needing review. |
| `DELETE /assets/:id`, `DELETE /audience/:id` | A sync bridge removes something unpublished or deleted |
| `PUT /files/:name` | Nice to have. Stores a file in R2 for transcription. |
| `POST /webhooks/unipile` | Later |

### 3. Processing (Queue messages, not HTTP)

| Message | Steps |
| --- | --- |
| `asset.imported` | Attach to a work, resolve mentions to audience members, re-chunk and re-embed the work if its text changed |
| `audience.imported` | Resolve mentions that point at this member, regenerate the member's card, re-embed it |
| `ranks.recompute` (daily Cron) | Recompute `rank_percentile` and `top_decile` within each show and kind |

Tagging isn't a store step: records arrive tagged by whoever extracted them, with `tagged_by` and `tag_confidence`.

### 4. Store

| Route | Does |
| --- | --- |
| `GET /assets`, `GET /assets/:id` | List with filters; one asset with its work, its other platforms, its derivatives and its metric history |
| `PATCH /assets/:id` | A human confirms or fixes tags, which sets `tagged_by` to `human` and clears `needs_review` |
| `GET /works?missing_platform=spotify` | Works that are out somewhere but missing from a platform |
| `GET /audience`, `GET /audience/:id`, `PATCH /audience/:id` | Members with filters; one member with topics and mentions; record a contact |
| `GET /topics`, `POST /topics`, `PATCH /topics/:id` | The tenant's vocabulary; accept or reject suggestions |

### 5. Search

| Route | Does |
| --- | --- |
| `POST /search/content` | `{ query, filters?, limit? }` to chunks with their works, assets, scores and timestamps |
| `POST /search/audience` | `{ asset_id? \| query? \| topic_ids?, limit? }` to ranked members with reasons |

### 6. Agent tools

Thin wrappers over seams 4 and 5, scoped to the caller's tenant. They can be served as MCP from the same Worker once the routes exist.

There's no `describe_schema` tool. The schema is fixed and versioned in `packages/ontology`, which already exports JSON Schema, so each tool's input and output schemas are generated from it and the agent learns every field and enum from the tool definitions themselves. The one part that varies per tenant, the topic list (and shows, once there's a second tenant), is written into the tools' enums when we build the tool list for that tenant. A `list_topics` lookup only earns its place if the list grows past what fits in a tool definition.

| Tool | Backed by | Purpose |
| --- | --- | --- |
| `search_content` | `POST /search/content` | Find works or moments for a topic, news hook or question |
| `get_asset` | `GET /assets/:id` | Full detail: every platform, derivatives, metrics |
| `find_amplifiers` | `POST /search/audience` | Who should push this, and why |
| `get_audience_member` | `GET /audience/:id` | Segment, topics, channels, last contact |
| `related` | D1 queries | Works that share topics or people with a given work or member |
| `list_gaps` | `GET /works`, `GET /assets`, `GET /audience` | Missing platforms, missing derivatives, top decile work not reposted lately, members not contacted lately |
| `update_tags` | `PATCH /assets/:id` | Writes tags with provenance and confidence, flagged for review below the threshold |
| `log_contact` | `PATCH /audience/:id` | Records that someone was contacted |

### 7. Later: the feedback loop

A Cron Trigger polls Unipile for each asset's URL, writes `metric_snapshots` and `engagements`, and raises `inferred` weights in `audience_topics`. That loop is what makes amplifier ranking get better on its own. Unipile reaches LinkedIn through the user's session rather than LinkedIn's official API, so connecting an account carries some risk of LinkedIn restricting it.

## Build order

1. Auth, tenant and API keys, and the D1 migrations.
2. `POST /import` with the validator, works, header chunks and FTS5.
3. Passage chunks, embeddings, `POST /search/content` and the content tools.
4. Audience import, cards and `POST /search/audience`.
5. Ranks and `list_gaps`.
6. Nice to have: file uploads and transcription, chapters, Unipile.

## Bindings

What `workers/api/wrangler.jsonc` will need: `DB` (D1 `day35`), `VECTORS` (Vectorize `day35`), `AI` (Workers AI) and `INGEST` (a Queue, produced and consumed by the API Worker). `FILES` (R2 `day35-assets`) only when file hosting arrives.

## Open

- **Resolved in contract 0.2:** audience members now carry `name` and `linkedin_url` (the match keys for guests), topics are records with English and French names, assets carry `moments` with topics, and `show` and `relationship_to_ovni` are tenant data rather than fixed enums. The tables above follow it.
- **Still OVNI shaped:** the audience `segment` list and `partner_type` (`ovni_partner`) are fixed in the contract. A second tenant will want to shape those too.
- **Do CMS transcripts carry timestamps?** If not, finding a clip by time needs our own transcription.
- **How do we group platform copies into works?** First guess: same `show`, `episode_number` and `kind`, falling back to the same text, falling back to one work per asset. A `work_id` in the contract would be cleaner.
- **Do agents run inside the API Worker per request, or as Agents SDK DOs per tenant with alarms?**

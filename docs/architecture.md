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
| Search | Voyage `voyage-4` embeddings and `rerank-3`, Vectorize and D1 FTS5, fused in our own code | Decided |
| Judgments | TypeSafe (Jev) tags chunk topics and decides which platform copies are one work. Code makes the decision from its answers. | Decided |
| Summaries | Claude Haiku 5.5 writes a one or two sentence summary for chunks that no moment covers | Decided |
| Contract | Structure only. No tenant's data lives in `packages/ontology` or `docs/ontology.md`: starter values are a tenant seed in `seeds/<tenant>/`. | Decided |
| Agents | Typed tools generated from `packages/ontology`, never raw SQL, served over MCP beside the plays tools | Proposal |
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
- **MCP sign-in** is OAuth on the MCP host, `day35.build40for40.com`. The Worker is the OAuth authorization server for MCP clients (`@cloudflare/workers-oauth-provider`, grants and tokens in the `OAUTH_KV` namespace) and sends people to AuthKit to sign in. After AuthKit, a "signed in as" page lets them continue or sign out and switch account. Continue runs the same `tenantFor` as the website's callback, so a first sign-in creates the organization here too, and the grant's props carry `{ tenantId, userId }`. The AuthKit client needs `https://day35.build40for40.com/callback` as a redirect URI and `https://day35.build40for40.com/switch-account` as a logout URI.
- **Why a subdomain:** the OAuth issuer is the host's origin, so its metadata and the protected resource document sit at the root of the host (`/.well-known/...`), and claude.ai has asked for the root documents first. On `build40for40.com` the root belongs to the site, and claiming it for one app would break the next. Cloudflare routes could send `build40for40.com/.well-known/oauth-protected-resource/day35/*` to this Worker, but not the root documents without taking them for the whole domain. Every past MCP day made the same call (see the kit's `mcp-server` skill).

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
  Q --> W[group into works with TypeSafe, resolve mentions] --> C[chunk, summarise, tag topics] --> E[embed with voyage-4]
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
| `tenants` | `id` (WorkOS organization id), `name`, `topic_list_version` (starts at 1, goes up when a split is approved or a topic is added), `created_at` |
| `api_keys` | `id`, `tenant_id`, `name`, `key_hash`, `created_at`, `last_used_at`, `revoked_at` |

### Vocabulary

| Table | Columns |
| --- | --- |
| `topics` | `id` (the contract's slug, for example `fundraising`), `tenant_id`, `parent_id` (null for a top-level topic, otherwise a top-level topic's id, two levels at most), `label_en`, `label_fr`, `belongs`, `not_belongs` (nullable), `status` (`active` or `suggested`), `created_at`. This is the contract's topic record, so a tenant's list can be loaded as is. The `belongs` and `not_belongs` lines go into the extraction and tagging agents' prompts. Accepted `topic_suggestions` become rows here. The first tenant's starter topics are a seed in `seeds/ovni/topics.json`, not part of the contract. |
| `shows` | `id` (slug), `tenant_id`, `label`, `language`. The values `asset.show` may take. Seeded from `seeds/<tenant>/shows.json`. |
| `relationships` | `id` (slug), `tenant_id`, `label`. The values `relationship_to_tenant` may take. Seeded from `seeds/<tenant>/relationships.json`, and the validator takes the tenant's list. |
| `sub_values` | `id` (slug), `tenant_id`, `list` (`kind`, `platform` or `segment`), `parent` (a value of that fixed list), `label`. The values `sub_kind`, `sub_platform` and `sub_segment` may take. Seeded from `seeds/<tenant>/sub-*.json`. |
| `topic_proposals` | `id`, `tenant_id`, `parent_topic`, `children` (JSON, the full topic records and example asset ids), `reasons` (JSON), `item_count`, `asset_count`, `status` (`proposed`, `approved` or `rejected`), `proposed_at`, `decided_at`, `decided_by`. The contract's `topic_proposal` record. Approving one inserts its children into `topics` and raises `tenants.topic_list_version`. |
| `tag_changes` | `tenant_id`, `asset_id`, `moment_id` (nullable), `at`, `by`, `removed` and `added` (JSON topic ids). Written when a person changes a tag. The contract's `tag_history` is loaded from here, and the overrides test for a too-broad topic counts it. |

### Content

| Table | Columns |
| --- | --- |
| `works` | `id`, `tenant_id`, `kind`, `show`, `episode_number`, `title`, `language`, `text_hash`, `parent_work_id`. One piece of content across every platform it's on. Computed by the store. |
| `work_matches` | `tenant_id`, `asset_id`, `candidate_asset_id`, `same_content`, `same_guest`, `clip_of` (TypeSafe probabilities), `decision` (`linked`, `review`, `separate`), `decided_by` (`code` or `human`), `created_at`. Every pair the matcher looked at, so a person can settle the `review` ones. |
| `assets` | The contract's Asset record, one row per item per platform. Primary key (`tenant_id`, `id`). Adds `work_id`. Columns for everything we filter or sort on: `kind`, `show`, `episode_number`, `language`, `platform`, `url`, `title`, `published_at`, `parent_id`, `guest`, `timeliness`, `tagged_by`, `tag_confidence` (the lowest `asset_topics.confidence`), `needs_review`, `topic_list_version`, `sub_kind`, `sub_platform`, the latest metrics, `metrics_updated_at`, `rank_percentile`, `top_decile`. JSON columns: `keywords`, `topic_suggestions`, `missing_derivatives`, `audience_segments`. The contract's `moments` are not a column: they load into `asset_moments`. Plus `text`, `contract_version` and `updated_at`. |
| `asset_topics` | `tenant_id`, `asset_id`, `topic_id`, `confidence`. At most three per asset. `assets.tag_confidence` is the lowest of them. |
| `asset_moments` | `id`, `tenant_id`, `asset_id`, `ordinal`, `start_ms`, `end_ms`, `summary`, `clip_worthy`. The contract's moments: timed stretches of an episode, in order, with no overlap. |
| `moment_topics` | `tenant_id`, `moment_id`, `topic_id`, `confidence`. At most two per moment. |
| `asset_mentions` | `tenant_id`, `asset_id`, `name`, `type` (`person` or `company`), `role` (`guest` or `mentioned`), `audience_member_id` (null until resolved) |
| `metric_snapshots` | `tenant_id`, `asset_id`, `captured_at`, one nullable column per contract metric. Never overwritten. |
| `chunks` | `id`, `tenant_id`, `work_id`, `ordinal`, `kind` (`header` or `passage`), `text`, `char_start`, `char_end`, `position` (0 to 1 through the text), `timing` (`exact` or `none`), `start_ms`, `end_ms` (null when `timing` is `none`), `speakers` (JSON), `moment_id` (nullable), `summary`, `summary_source` (`moment` or `generated`), `embedded_at`. A passage chunk gets the `moment_id` of the moment its time range falls in and inherits that moment's summary and topics. A chunk no moment covers, which includes every chunk of a text without timestamps, gets a generated summary and TypeSafe topics. |
| `chunk_topics` | `tenant_id`, `chunk_id`, `topic_id`, `score`, `source` (`moment` or `typesafe`). Every chunk's topics in one place, so search filters by topic whether or not the text had timestamps. |
| `chunks_fts` | FTS5 over `chunks.text` and `chunks.summary`, tokenizer `unicode61 remove_diacritics 2` so "réseau" matches "reseau" |

### Audience

| Table | Columns |
| --- | --- |
| `audience_members` | The contract's Audience member record. Primary key (`tenant_id`, `id`). Columns for the common fields: `name`, `linkedin_url`, `segment`, `sub_segment`, `status`, `role`, `organisation`, `city`, `country`, `preferred_channel`, `last_contacted_at`, `can_amplify`, `consent`. JSON: `languages`, `relationship_to_tenant`, `owned_channels`, and `segment_fields` for the per-segment keys. Plus `card_text`, `card_embedded_at`, `contract_version`, `updated_at`. |
| `audience_topics` | `tenant_id`, `audience_member_id`, `topic_id`, `source` (`declared` from the record, or `inferred` from engagement), `weight` |
| `audience_fts` | FTS5 over role, organisation and the text in `segment_fields` |

### Log

| Table | Columns |
| --- | --- |
| `events` | `id`, `tenant_id`, `type`, `asset_id`, `audience_member_id`, `actor`, `payload` (JSON), `occurred_at`. A log of contacts and sends. `day35.logContact` writes `type = 'contact'` with the channel and note in `payload` (migration `0004_store.sql`, beside `tag_changes`). |

### Later, with Unipile

| Table | Columns |
| --- | --- |
| `engagements` | `id`, `tenant_id`, `asset_id`, `audience_member_id`, `kind` (reaction, comment, share, reply), `occurred_at` |

### Vectorize

One index, `day35`, 1024 dimensions (the `voyage-4` default) with cosine similarity, one namespace per tenant. Vector ids are unique across the whole index, not per namespace: `c:<chunk id>` (a chunk id already hashes its tenant in) and `m:<hash of tenant id and member id>`, which `audience_members.vector_id` maps back to the member. Metadata indexes, created before the first insert: `type`, `show`, `kind`, `language`, `timeliness`, `published_at`, and `topic`, the chunk's highest scoring topic, so the vector side can filter by topic too.

## Chunking

A chunk is the unit search returns, so it should be one self-contained moment: something you could quote, clip or repost. Chunks hang off the **work**, so the YouTube and Spotify copies of an episode share one set and search doesn't return the same passage twice.

1. **A header chunk for every work, always.** Title, show, episode number, guest, companies, keywords, and the first 500 characters of `text`. Every asset is findable even when `text` is null, which will be common for CMS records.
2. **Passages from `text`, by shape:**
   - **Transcript with timestamps or speaker labels** (`[00:12:30]`, `Name:` at the start of lines): pack whole speaker turns up to about 1,500 characters, which is roughly 90 seconds of speech. Split a longer turn at sentence ends. Keep `start_ms`, `end_ms` and the speakers.
   - **Plain long text** (a transcript without timestamps, a newsletter, PDF text): split on headings and blank lines, then pack paragraphs up to about 1,500 characters.
   - **Short text** (a post, a carousel caption): one passage, or the header alone if it already holds it all.
   - Each passage repeats the previous passage's last sentence, so a thought cut at a boundary survives in one of them.
3. **Embed with context.** Embed `"{show} · {title} · {guest}\n{summary}\n{passage}"` with `input_type: "document"`, so a passage like "and that's why we passed" is still findable by who and what. Store and full-text index the passage and its summary.
4. **Why about 1,500 characters:** small enough that a hit points at a moment, big enough to hold a whole thought, and about 400 tokens in English or French. `voyage-4` takes far longer input, so the limit is about precision, not the model.
5. **Re-chunk when a work's `text_hash` changes,** deleting its old vectors by id first. Rerunning is always safe.

### Timestamps we can't count on

We don't know whether CMS transcripts carry timestamps, so the chunker never needs them.
- **Every chunk records where it sits in the text:** `char_start`, `char_end` and `position`, from 0 to 1.
- **`timing` is `exact`** only when the chunker read real timestamps from the text, and then `start_ms` and `end_ms` are set. Otherwise it's `none`, and both are null.
- **Agents say where a moment is** either way: "at 12:30" with exact timing, "about a third of the way in" without, always with the asset's link.
- **Later:** transcribing the audio ourselves fills in exact timings for works that lack them.

### Summaries and topics on every chunk

Search has to filter and read by topic and summary whether or not the text had timestamps.
- **A chunk inside a contract moment** takes the moment's `summary` and topics (`summary_source` and `source` are `moment`). The extraction agent already did this work, so we don't redo it.
- **Any other chunk** gets both from us:
  - **Summary:** Claude Haiku 5.5 writes one or two plain sentences per chunk, in the chunk's language. It does every chunk of a work in one call.
  - **Topics:** one TypeSafe Noul per tenant topic ("Is `passage` mainly about {label}?"), with the topic's `belongs` and `not_belongs` lines as its criteria. All of a chunk's topic questions go in one request. Code keeps up to two topics scoring 0.7 or more.
- **Both are searchable:** the summary is in `chunks_fts` and in the embedded text, and the topics are in `chunk_topics` and the `topic` metadata on the vector.

## Matching platform copies into works

The YouTube, Spotify and LinkedIn copies of one episode arrive as separate assets. TypeSafe makes the judgments, and code makes the decision.

1. **Candidates, in code:** for each new asset, other assets of the tenant with the same `kind` family (audio and video, or text), published within 14 days of it or sharing its `show` and `episode_number`. Nothing else goes to TypeSafe.
2. **Judgments, one TypeSafe request per pair,** with both records' title, platform, published date, guest and the first 1,000 characters of text as state. Three Nouls:
   - `same_content`: are these the same episode or piece of content, published in two places?
   - `same_guest`: do they feature the same guest?
   - `clip_of`: is one a short cut taken from the other?
3. **Decision, in code:**

| `same_content` | `clip_of` | Decision |
| --- | --- | --- |
| 0.7 or more | below 0.7 | `linked`: same work |
| any | 0.7 or more | `separate`, and the shorter one's work gets `parent_work_id` |
| 0.3 to 0.7 | below 0.7 | `review`: separate for now, listed for a person to settle |
| below 0.3 | below 0.7 | `separate` |

`same_guest` breaks ties in the review band. A low `same_guest` with a high `same_content` also goes to `review`, because two copies of one episode can't have different guests. Every pair and its scores land in `work_matches`.

## Search

The index and keyword search run on Cloudflare. Embeddings and reranking come from Voyage AI, the provider Anthropic recommends, because content comes in English and French. Fusing the two result lists is about 30 lines of our own code.

| Piece | Product | Notes |
| --- | --- | --- |
| Embeddings | Voyage `voyage-4` through the Voyage AI API (`https://api.voyageai.com/v1/embeddings`; reranking at `/v1/rerank`). Our key comes from the Voyage dashboard, so the Atlas endpoint refuses it. | Multilingual, 1024 dimensions by default. `input_type` is `document` at ingest and `query` at search. Kept behind one `embed(texts, inputType)` function, so the provider can change. |
| Vector index | Cloudflare Vectorize | See Tables. Dimensions are fixed at creation, so changing model means re-embedding. |
| Keyword index | D1 FTS5 | BM25 ranking through `bm25()`. Catches proper nouns that embeddings miss. |
| Reranker | Voyage `rerank-3` | One call reranks the top 20 passages against the query. Its French quality is checked before we rely on it. |

### Content search

1. Embed the query with `voyage-4`, `input_type: "query"`.
2. In parallel: Vectorize `query` in the tenant's namespace with the metadata filter, top 50, and FTS5 `MATCH` in D1 with the same filters as SQL, top 50.
3. Fuse with reciprocal rank fusion: each chunk scores the sum of `1 / (60 + rank)` over the lists it appears in.
4. Rerank the top 20 with `rerank-3`, passing each chunk's summary and passage.
5. Load the chunks, their works and the works' assets (every platform URL) from D1, and return them with scores, summaries, topics and where they sit (time or position).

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
| `GET /auth/callback` | Exchanges the code, creates the organization on first sign-up, sets the session cookie and lands on the setup page, `/day35/start/` |
| `POST /auth/logout` | Clears the session |
| `GET /me` | The user and their `role`, `owner` or `member` (both null for an API key), their tenant, and `setup`: counts of the tenant's onboarding answers, shows, active topics, relationships, assets, audience members and live API keys, which the setup page ticks its steps off from |
| `POST /keys`, `DELETE /keys/:id` | Tenant-scoped API keys for bridges and agents |
| `GET /onboarding` | The setup questions with the tenant's answers, the `setup` counts, their shows, topics and relationships, and `next`, the steps left |
| `PUT /onboarding/answers/:question` | Saves one answer in the creator's own words, or clears it when blank. Answers live in `onboarding_answers` |
| `GET /members`, `DELETE /members/:id` | The owner's list of the tenant's WorkOS members, and removing one. The owner is the WorkOS `admin`, everyone else a `member` |
| `GET /invites`, `POST /invites`, `DELETE /invites/:id` | The owner's open one-time invite links: list, make (the link is shown once) and revoke. Links last 7 days |
| `GET /join/:token` | Public preview of an open invite. `GET /auth/login?invite=<token>` then joins the person to the tenant as a member after sign-in |
| `GET /spaces`, `POST /spaces/:id` | The signed-in person's spaces with their role in each, and moving the session to another of them. The last one used is kept in `last_spaces` and opens on the next sign-in |

On the MCP host, `https://day35.build40for40.com`, the OAuth library and the sign-in pages:

| Route | Does |
| --- | --- |
| `POST /mcp` | The MCP server, for an OAuth token or an API key. `401` with `WWW-Authenticate` pointing at the resource metadata otherwise. `/` answers the same for anything but a browser, which goes to `/day35/` |
| `GET /.well-known/oauth-protected-resource/mcp` | Protected resource metadata (RFC 9728), also served at `/.well-known/oauth-protected-resource` |
| `GET /.well-known/oauth-authorization-server` | Authorization server metadata (RFC 8414) |
| `POST /register`, `POST /token` | Dynamic client registration, code and refresh token exchange |
| `GET, POST /authorize` | Consent page, then AuthKit |
| `GET /callback`, `POST /account` | Back from AuthKit, the "signed in as" page, and its continue or switch |
| `GET /switch-account` | Where WorkOS logout returns, straight back to AuthKit in the same authorization |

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

Built in `workers/api/src/store/`. Every route answers 401 without an API key or session.

| Route | Does |
| --- | --- |
| `GET /assets`, `GET /assets/:id` | List with filters (`show`, `kind`, `platform`, `language`, `topic`, `work_id`, `needs_review`, `top_decile`, `published_after`, `published_before`, `q`); one asset with its work, its other platforms, its parent and derivatives, moments, mentions, metric history and tag history |
| `PATCH /assets/:id` | `{ topics: [{ id, confidence? }], tagged_by?, by? }`. A human confirms or fixes tags, which sets `tagged_by` to `human` and clears `needs_review`; an agent's tags below 0.7 are flagged for review. Each change lands in `tag_changes`. |
| `GET /works?missing_platform=spotify` | Works with every platform they're on and `missing_platforms`: platforms at least half (and at least two) of the show's works of that kind are on |
| `GET /audience`, `GET /audience/:id`, `PATCH /audience/:id` | Members with filters (`segment`, `consent`, `can_amplify`, `topic`, `relationship`, `not_contacted_days`, `q`); one member with topics, mentions and contacts; record a contact `{ contacted_at?, channel?, asset_id?, note?, by? }`, which logs an `events` row and moves `last_contacted_at` forward. Refused for anyone `opted_out`. |
| `GET /topics`, `POST /topics`, `PATCH /topics/:id`, `DELETE /topics/:id` | The tenant's vocabulary with usage counts; add a topic (`active` or `suggested`); accept a suggestion with `{ "status": "active" }`, which raises `topic_list_version`; reject a suggested one |
| `GET /work-matches`, `PATCH /work-matches` | The `review` band of `work_matches`; settle a pair with `{ asset_id, candidate_asset_id, decision: "linked" \| "separate" }`. `linked` moves the asset into the candidate's work and queues both; either way `decided_by` becomes `human`. |
| `GET /gaps?types=` | `missing_platform`, `missing_derivative`, `not_reposted` (top decile with nothing new out in `repost_days`, default 90) and `not_contacted` (can amplify, not contacted in `contact_days`, default 60) |
| `GET /related?asset_id= \| work_id= \| audience_member_id=` | Works sharing topics or people, a shared person counting double |

### 5. Search

| Route | Does |
| --- | --- |
| `POST /search/content` | `{ query, filters?, limit? }` to chunks with their works, assets, scores and timestamps |
| `POST /search/audience` | `{ asset_id? \| query? \| topic_ids?, limit? }` to ranked members with reasons |

### 6. Agent tools

Served over MCP at `https://day35.build40for40.com/mcp` (Streamable HTTP) from the API Worker, in `workers/api/src/mcp/`, and still at `POST /day35/api/mcp` for API keys. It's stateless: each request builds a fresh server for the tenant of the OAuth grant or the API key (`resolveExternalToken` turns a `d35_` key into the same props a grant has), with `createMcpHandler` from `@modelcontextprotocol/server`, so there's no session and no Durable Object. The tools call the store and search code in process, never over HTTP, and search tools answer with a tool error while `VOYAGE_API_KEY` is missing.

There's no `describe_schema` tool. The schema is fixed and versioned in `packages/ontology`, which already exports JSON Schema, so each tool's input and output schemas are generated from it and the agent learns every field and enum from the tool definitions themselves. The one part that varies per tenant, the topic list (and shows, once there's a second tenant), is written into the tools' enums when we build the tool list for that tenant. A `list_topics` lookup only earns its place if the list grows past what fits in a tool definition.

| Tool | Backed by | Purpose |
| --- | --- | --- |
| `search_content` | `POST /search/content` | Find works or moments for a topic, news hook or question |
| `get_asset` | `GET /assets/:id` | Full detail: every platform, derivatives, metrics |
| `find_amplifiers` | `POST /search/audience` | Who should push this, and why |
| `get_audience_member` | `GET /audience/:id` | Segment, topics, channels, last contact |
| `related` | `GET /related` | Works that share topics or people with a given asset, work or member |
| `list_gaps` | `GET /gaps` | Missing platforms, missing derivatives, top decile work not reposted lately, members not contacted lately |
| `execute` | The `day35.*` API below | Runs the agent's script, so every save goes through one tool |

Reads are tools of their own, marked read-only, so a lookup never asks for approval. Every write goes through `execute`, our usual pattern for token efficiency (the kit's `agent-memory` skill, Day 24's coach): the agent writes one async arrow function that calls `day35.*`, and it runs in a fresh Dynamic Worker isolate (the `LOADER` binding, `@cloudflare/codemode`) with no network and no bindings. Each `day35.*` call runs back on the host, checked against the same Zod schema as before, so a multi-step save is one round trip and only what the script returns comes back. The API holds every read too, so a script can find someone and log the contact in one call. `execute`'s description carries the `day35.*` declarations, generated from those schemas (`workers/api/src/mcp/execute.ts`, with the operations in `operations.ts`).

| `day35.*` write | Backed by | Purpose |
| --- | --- | --- |
| `updateTags` | `PATCH /assets/:id` | Writes tags with provenance and confidence, flagged for review below the threshold |
| `logContact` | `PATCH /audience/:id` | Records that someone was contacted |
| `savePlays`, `skipPlay` | `POST /plays`, `PATCH /plays/:id` | The morning run, and a skip with its reason |
| `saveAnswer`, `setVocabulary`, `addContent`, `addAmplifiers` | The onboarding code | Setting a creator up by talking to them |
| `removeMember`, `createInvite`, `revokeInvite` | The members code | The owner managing who's in their space |

The same MCP server also serves the plays reads from [plays.md](plays.md) (`list_occasions`, `list_plays`) and its writes (`day35.savePlays`, `day35.skipPlay`) as thin wrappers over Lawrence's routes, so the Noon Post connects to one server. They call `handlePlays` in process on a request marked with the tenant the MCP request already resolved to (`onBehalfOf` in `auth/session.ts`), since an OAuth token means nothing to the plays routes. `search_content`, `list_gaps`, `find_amplifiers` and `day35.logContact` are the store calls that skill makes.

Onboarding has its own operations, in `workers/api/src/mcp/onboarding.ts`, so a creator can be set up by talking to Claude instead of filling in forms. The `get_onboarding` tool returns the setup questions, the answers so far and the `next` steps. `day35.saveAnswer` keeps a reply in the creator's words. `day35.setVocabulary` replaces whichever of the shows, topics and relationships lists it's given, with ids slugged from labels and `none` always kept. `day35.addContent` and `day35.addAmplifiers` take a few fields per item (a title, a URL and a date, or a name and how the creator knows them), draft full contract records from them and run them through the same import as `POST /import`. The `onboard` prompt walks an agent through all of it, and the setup page hands over to it.

The owner's member operations, in `workers/api/src/mcp/members.ts`, do what the Members page does: the `list_members` and `list_invites` tools, and `day35.removeMember`, `day35.createInvite` (which returns the one-time link once, for the owner to send) and `day35.revokeInvite`. Every call checks with WorkOS that the user behind the OAuth grant owns the space, so members and API keys get an error. The old `/day35/api/mcp` path carries no user, so it can't use them either.

The tenant's active topic ids are written into `search_content`'s `topic` filter as an enum, and listed in the other tools' descriptions, `execute`'s description and the server's instructions.

### 7. Later: the feedback loop

A Cron Trigger polls Unipile for each asset's URL, writes `metric_snapshots` and `engagements`, and raises `inferred` weights in `audience_topics`. That loop is what makes amplifier ranking get better on its own. Unipile reaches LinkedIn through the user's session rather than LinkedIn's official API, so connecting an account carries some risk of LinkedIn restricting it.

## Build plan

The store is built by parallel agent sessions, each in its own worktree with its own PR, in phases. A phase starts once everything in the one before it has merged. Ben coordinates.

### Rules for every session

- **Start from the latest `main`.** Fetch, branch from `origin/main`, then read `AGENTS.md`, this file, [ontology.md](ontology.md) and [plays.md](plays.md) as they are now. Samira and Lawrence are pushing in parallel, so the repo may have moved since this plan was written.
- **Check for overlapping work first.** List open PRs and recent commits (`gh pr list`, `git log origin/main -15`). If someone already built or is building part of the unit, build on it, or stop and report rather than redo it.
- **Stay in your files.** Each unit owns the paths listed below. Anything else is read only, except wiring your routes into `workers/api/src/index.ts`. `src/plays/` and `skills/` are Lawrence's, and `packages/ontology/` and `docs/ontology.md` are Samira's, except where a unit's brief says otherwise.
- **Merge `origin/main` again before opening the PR,** and again if it conflicts later. Never rebase a pushed branch.
- **Ship it:** a PR with auto-merge (`gh pr merge --auto --squash`), then watch CI until it's green and merged. Report what landed, what didn't and anything another unit needs to know.
- **Public repo:** fake fixtures only, no real names, no secrets, no OVNI data in the contract.

### Phase 1

| Unit | Owns | Done when |
| --- | --- | --- |
| **Neutral contract** | `packages/ontology/`, `docs/ontology.md`, new `seeds/ovni/` | No tenant's data is left in the contract. OVNI's topics, shows and relationships live in `seeds/ovni/*.json`, and the validator and CLI take a tenant's lists, with no built-in starter. `relationship_to_ovni` is `relationship_to_tenant`, `ovni_portfolio` is `in_portfolio`, `past_ovni_coverage` is `past_coverage`, and `partner_type` is `team_partner` or `other_partner`. Examples in the doc are generic. Contract 0.3, JSON Schema regenerated, tests pass. |
| **Foundation** | `workers/api/migrations/`, `workers/api/src/db/`, `workers/api/wrangler.jsonc`, `worker-configuration.d.ts`, test helpers | The D1 `day35` database exists, and the first migration creates every table in this file except the plays tables, which Lawrence adds. The Vectorize index `day35` (1024, cosine) has its metadata indexes, and the `day35-ingest` queue exists. Bindings are in wrangler, a tenant-scoped data module is ready, migrations apply in tests and on deploy, and the plays routes still work. |

### Phase 2

| Unit | Owns | Done when |
| --- | --- | --- |
| **Auth and keys** | `workers/api/src/auth/`, `workers/api/src/keys/` | AuthKit login, callback (creating the organization on first sign-up), logout and `/me` work. API keys are created, hashed and revoked. One `requireTenant(request, env)` resolves a session or key to a tenant, ready for the plays routes to replace `tenantFor` and `PLAYS_TOKEN`. |
| **Import** | `workers/api/src/import/` | `POST /import` validates JSON Lines with `@day35/ontology` against the tenant's seeded lists. It upserts assets, moments, mentions and audience members, enqueues messages, and answers with the checker's report. The delete routes work. |
| **Chunker** | `packages/chunker/` | A pure library: header chunk plus passages, shape detection, character positions always, timings only when present, one-sentence overlap. Tested on fake English and French texts with and without timestamps. |
| **Enrichment** | `packages/enrich/` | All TypeSafe questions live in one module (chunk topics, work matching), alongside the Haiku 5.5 chunk summaries, Voyage `embed` and `rerank`, and the work matching decision table in code. Tested against recorded responses. A live probe on fake English and French text runs only with Ben's OK. |
| **Search** | `workers/api/src/search/` | `POST /search/content` (FTS5 and Vectorize, RRF, `rerank-3`) and `POST /search/audience` (amplifier scoring) work against seeded test data, with the embedder and reranker injected. |

### Phase 3

| Unit | Owns | Done when |
| --- | --- | --- |
| **Pipeline** | `workers/api/src/pipeline/` | The queue consumer groups assets into works, resolves mentions, chunks, summarises, tags, embeds and indexes. The daily Cron recomputes ranks. Rerunning a work is safe. |
| **Store and tools** | `workers/api/src/store/`, `workers/api/src/mcp/` | The store routes and every agent tool above work, plus the plays tools, served over MCP and scoped by API key. |

### Phase 4

Ben loads a fake JSONL fixture into the deployed API and checks import, works, search and amplifiers end to end.

## Bindings and secrets

What `workers/api/wrangler.jsonc` will need: `DB` (D1 `day35`), `VECTORS` (Vectorize `day35`), `INGEST` (the `day35-ingest` queue, produced and consumed by the API Worker), `OAUTH_KV` (KV `day35-oauth`, for MCP sign-in) and the `MCP_RESOURCE` var. `FILES` (R2 `day35-assets`) only when file hosting arrives.

Worker secrets: `VOYAGE_API_KEY`, `TYPESAFE_API_KEY`, `ANTHROPIC_API_KEY` and `WORKOS_API_KEY` (org secrets, so never add them to the repo), `WORKOS_CLIENT_ID` and `WORKOS_COOKIE_PASSWORD`. As everywhere in 40 for 40, a deploy passes a secret only when it's set, and a route that needs a missing one answers 503.

## Open

- **Resolved in contract 0.2:** audience members now carry `name` and `linkedin_url` (the match keys for guests), topics are records with English and French names, assets carry `moments` with topics, and `show` and relationships are tenant data rather than fixed enums. The tables above follow it.
- **Still shaped by one tenant:** the audience `segment` list. A second tenant will want to shape it too.
- **Do CMS transcripts carry timestamps?** The design works either way (see Chunking). With them, moments and clips get exact times.
- **Do agents run inside the API Worker per request, or as Agents SDK DOs per tenant with alarms?**

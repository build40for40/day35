# Architecture

> **Proposal, Day 35.** Written after the storage, auth and search discussion. It sits beside [ontology.md](ontology.md): that file is about what we store, this one is about where it lives, how agents find it and where the seams are. Samira owns the database structure and the ontology, so anything here that touches them is a suggestion for her to react to.

## Summary

| Area | Proposal | Status |
| --- | --- | --- |
| Storage | One new D1 database, `day35`, with `tenant_id` on every row | Agreed in principle |
| Auth | WorkOS AuthKit on the shared app, one WorkOS organization per tenant | Agreed |
| Files | One R2 bucket, `day35-assets`, keyed by tenant | Proposal |
| Processing | A Cloudflare Queue between ingest and the tagging, embedding and indexing steps | Proposal |
| Search | Workers AI embeddings, Vectorize, D1 FTS5 and the Workers AI reranker, fused in our own code | Proposal |
| Agents | Typed tools on the API Worker, never raw SQL | Proposal |
| Social accounts | Unipile, after the MVP | Later |

## Storage: D1 or Durable Objects

**D1, for:**
- The team already runs it everywhere: migrations, `wrangler d1 execute`, the `admin` dashboard.
- Queries across tenants are one `SELECT`, which helps admin views and debugging on stream.
- FTS5 full-text search is built in.

**D1, against:**
- Tenant isolation is only a `tenant_id` filter, so one missing `WHERE` leaks a tenant's brain.
- One schema for everyone, so tenant-shaped ontology has to live in data, not DDL.
- One primary and a 10 GB cap. Fine for an MVP, a ceiling later.

**Durable Objects (one SQLite DO per tenant), for:**
- Hard isolation: each tenant's brain is its own database.
- Compute next to the data. The Agents SDK is built on DOs, and alarms suit scheduled plays like Rerun or "LP not contacted lately".
- 10 GB per tenant and horizontal scale with no work.

**Durable Objects, against:**
- No query across tenants without fanning out or keeping a separate index.
- Migrations run per object when it wakes, so we need a versioned migration runner.
- Harder to inspect live, and a new pattern for the team.

**Why D1.** The headline DO advantage, a schema per tenant, is weaker than it looks: we would never let a tenant run DDL, so in both designs the tenant's ontology is data (field definitions plus validated JSON attributes). With that settled, D1 wins on build speed, visibility and familiarity. Every query goes through one module that takes `tenant_id` as a required argument. If we later want an agent per tenant with alarms, it becomes an Agents SDK DO keyed by tenant that reads and writes D1, and the data stays where it is.

## Auth

- **AuthKit** on the shared 40 for 40 application. Add `https://build40for40.com/day35/api/auth/callback` as a redirect URI and `https://build40for40.com` as an origin on the client.
- **Tenant = WorkOS organization.** Signing up creates an organization and makes the user its admin, so inviting a producer or contractor later costs nothing. `tenant_id` is the organization id from the session.
- **Sessions** live in a sealed cookie set by the API Worker.
- **Machine credentials** for bridges and agents: tenant-scoped API keys, stored hashed in D1 (or WorkOS's own API keys if they fit). A key resolves to a tenant the same way a session does.

## How the brain is structured

Agents answer two questions: **what content fits this moment** and **who should push it**. The value is in the links between content and people, so the brain has three layers over one set of ids.

```mermaid
flowchart LR
  subgraph In[Bridge in]
    API[POST /ingest]
    Up[PUT /files]
    WH[Webhooks, later]
  end
  API --> Q[(ingest queue)]
  Up --> R2[(R2 day35-assets)]
  Up --> Q
  WH --> Q
  Q --> X[extract and transcribe] --> C[chunk] --> T[tag: topics, mentions, fit] --> E[embed]
  T --> D1[(D1: assets, chunks, people, topics, publications, engagements, events)]
  C --> D1
  E --> V[(Vectorize, namespace per tenant)]
  D1 --> F[FTS5 index]
  F --> S[hybrid search + rerank]
  V --> S
  D1 --> S
  S --> Tools[agent tools]
```

**Layer 1: the structured graph (D1).** The entities in [ontology.md](ontology.md), plus:

| Entity | Why |
| --- | --- |
| **Chunk** | A transcript or text segment with `start_ms` and `end_ms`. Search lands on the 40 second clip for a news hook, not just the episode. |
| **Engagement** | `person_id`, `publication_id`, kind (reaction, comment, share, reply), date. The best evidence of who amplifies what. |
| **Event** | Append-only log: ingested, tagged, published, contacted, engaged. Powers "last contacted", missing streaks and Rerun. |
| **FieldDefinition** | A tenant's custom fields per entity (name, type, allowed values). Values live in an `attributes` JSON column, validated on write. |
| **PersonTopic** | `person_id`, `topic_id`, weight, evidence count. Weights grow from engagement, not guesses. |

**Layer 2: keyword search (D1 FTS5).** Embeddings are poor at proper nouns, so a guest's surname, a company or a fund name needs exact matching. FTS5 virtual tables over asset titles, chunk text and person notes, ranked with BM25.

**Layer 3: semantic search (Vectorize).** What gets embedded:
- every chunk
- every asset summary
- a generated **profile card** per person: role, org, topics they engage with, past boosts, preferred channel

Each vector's id is the D1 row id, its namespace is the tenant, and its metadata holds the filters agents need (`type`, `asset_kind`, `show_id`, `evergreen`, `published_at`).

**Topics connect content and people.** Assets carry topics from the agent's tagging. People carry weighted topics from their engagement. Matching content to people is mostly topic overlap plus semantic similarity, which keeps every match explainable.

**Provenance on every agent-written fact:** source, confidence and who confirmed it, as in the ontology draft.

## Search on Cloudflare

Cloudflare has every piece we need. What it doesn't do is fuse D1 keyword results with Vectorize results for us, and that part is about 30 lines of our own code.

| Piece | Cloudflare product | Notes |
| --- | --- | --- |
| Embeddings | Workers AI `@cf/baai/bge-m3` | Multilingual and 1024 dimensions, in case some content is French. `@cf/baai/bge-base-en-v1.5` (768) if it is all English. |
| Vector index | Vectorize | One index, one namespace per tenant. Dimensions are fixed at creation, so changing model means re-embedding. Metadata indexes (up to 10) must exist before the first insert. |
| Keyword index | D1 FTS5 | BM25 ranking through `bm25()`. Use the `unicode61 remove_diacritics 2` tokenizer for French names. |
| Reranker | Workers AI `@cf/baai/bge-reranker-base` | A cross-encoder: takes the query and each passage, returns a score. 512 token input, so rerank chunks, not whole transcripts. |

### Content search

1. Embed the query with the same model used at ingest.
2. In parallel: Vectorize `query` in the tenant's namespace with the metadata filter, top 50, and FTS5 `MATCH` in D1 with the same filters as SQL, top 50.
3. Fuse with reciprocal rank fusion: each result scores the sum of `1 / (60 + rank)` over the lists it appears in.
4. Rerank the top 20 with `bge-reranker-base`.
5. Load the rows from D1 and return them with scores and timestamps.

### Finding amplifiers

1. **Candidates** from three sources, merged:
   - the asset summary against the person profile cards in Vectorize
   - people whose topics overlap the asset's topics
   - people who engaged with the asset's parent or siblings
2. **Score** each one: semantic similarity, topic overlap weight, past engagement rate, and a contact gap that favours people not contacted lately without picking anyone gone cold.
3. **Return** the ranked people, each with its reasons ("4 reactions on climate posts, last contacted 45 days ago") and preferred channel.

This is ordinary SQL plus arithmetic in the Worker, not a search engine feature, so it stays easy to tune.

### The managed alternative

[Cloudflare AI Search](https://developers.cloudflare.com/ai-search/configuration/indexing/hybrid-search/) now does BM25 plus vector with RRF and optional reranking out of the box, and supports an [instance per tenant](https://developers.cloudflare.com/ai-search/how-to/multitenancy/). Not the first choice because:
- it allows only 5 custom metadata fields per instance
- it indexes from its own data source asynchronously, so D1 and the index can drift
- finding amplifiers needs our own structured scoring anyway

If the DIY pipeline drags on the day, swap content search over to it and keep people search in D1.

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
| `PUT /files/:name` | Streams a file into R2 under the tenant's prefix, returns its `file_key` |
| `POST /ingest` | Takes `{ source, external_id, kind, title, text?, url?, file_key?, occurred_at, attributes? }`, creates a raw `Asset`, queues it, answers `202` with the `asset_id`. Idempotent on tenant, source and `external_id`, so a bridge can safely resend. |
| `POST /webhooks/unipile` | Later. Turns inbound messages into the same ingest payload. |

### 3. Processing (Queue messages, not HTTP)

| Message | Steps |
| --- | --- |
| `asset.ingested` | Extract text (Workers AI Whisper for audio), chunk, tag (topics, mentions, evergreen, format and audience fit), embed, index in Vectorize and FTS5, log `asset.indexed` |
| `person.changed` | Regenerate the profile card, re-embed it |
| `engagement.recorded` | Update `PersonTopic` weights, mark the person card stale |

### 4. Store

| Route | Does |
| --- | --- |
| `GET /assets`, `GET /assets/:id`, `PATCH /assets/:id` | List with filters; one asset with chunks, tags, derivatives and publications; change stage or confirm tags |
| `GET /people`, `POST /people`, `GET /people/:id`, `PATCH /people/:id` | People with topics, engagements and last contact |
| `GET /topics`, `POST /topics` | The tenant's vocabulary, plus suggested topics to approve |
| `GET /schema`, `PUT /schema` | The tenant's field definitions |
| `POST /publications`, `GET /publications?missing=true` | Record that an asset went out; list where it should be and isn't |
| `POST /engagements` | Record a reaction, comment or share by hand until polling exists |
| `POST /events` | Log a contact or any other dated fact |

### 5. Search

| Route | Does |
| --- | --- |
| `POST /search/content` | `{ query, filters?, limit? }` to chunks and assets with scores and timestamps |
| `POST /search/people` | `{ asset_id? \| query? \| topic_ids?, limit? }` to ranked people with reasons |

### 6. Agent tools

Thin wrappers over seams 4 and 5, scoped to the caller's tenant. They can be served as MCP from the same Worker once the routes exist.

| Tool | Backed by | Purpose |
| --- | --- | --- |
| `describe_schema` | `GET /schema`, `GET /topics` | Tells the agent this tenant's fields and vocabulary at the start of a run |
| `search_content` | `POST /search/content` | Find assets or clips for a topic, news hook or question |
| `get_asset` | `GET /assets/:id` | Full detail, including derivatives and where it is published |
| `find_amplifiers` | `POST /search/people` | Who should push this, and why |
| `get_person` | `GET /people/:id` | History, topics, channel, last contact |
| `related` | D1 graph queries | Assets sharing topics or people with a given asset or person |
| `propose_tags` | `PATCH /assets/:id` | Writes tags with provenance and confidence, for a human to confirm below a threshold |
| `log_event` | `POST /events` | Records a contact, a send or a decision |
| `list_gaps` | `GET /publications?missing=true`, `GET /people` | Missing publications and people not contacted lately |

### 7. Later: the feedback loop

A Cron Trigger polls Unipile for every `Publication` with an `external_id`, writes `Metric` snapshots and `Engagement` rows, and emits `engagement.recorded`. That loop is what makes amplifier ranking get better on its own. Unipile reaches LinkedIn through the user's session rather than LinkedIn's official API, so connecting an account carries some risk of LinkedIn restricting it.

## Build order

1. Auth, tenant and API keys, and the D1 migrations for the core tables.
2. `POST /ingest` for text and links, with the Queue consumer tagging and embedding.
3. `POST /search/content` and the matching agent tools.
4. People, engagements and `POST /search/people`.
5. Publications and `list_gaps`.
6. File uploads with transcription, then Unipile.

## Bindings

What `workers/api/wrangler.jsonc` will need: `DB` (D1 `day35`), `VECTORS` (Vectorize), `AI` (Workers AI), `FILES` (R2 `day35-assets`) and `INGEST` (a Queue, produced and consumed by the API Worker).

## Open

- English only, or French too? That decides the embedding model, the FTS tokenizer and whether the English and Chinese reranker is enough.
- Do agents run inside the API Worker per request, or as Agents SDK DOs per tenant with alarms?
- Where `Person` comes from, still open in [ontology.md](ontology.md).

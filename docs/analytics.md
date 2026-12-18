# Analytics: a headline number for every asset

> **Day 35, first cut.** Every asset in the store gets a few headline numbers, a history of them, and an honest "we couldn't read this one" when no source can see them. It sits on the tables and metric fields that already exist in [ontology.md](ontology.md) and [architecture.md](architecture.md) (`metric_snapshots`, the metric columns on `assets`, `rank_percentile`) and adds code in `workers/api/src/analytics/` and one migration. It never estimates, and it never invents a number.

## What a headline number is

A podcast episode and an email are measured differently, so each kind of asset has its own headline: the two numbers shown on the list. The mapping lives in one typed table in code (`src/analytics/headline.ts`) and this table is a copy of it.

| Kind | Headline | Why |
| --- | --- | --- |
| `episode` | views, avg_completion | Plays, and how much of it people actually listen to. |
| `short` | views, avg_completion | Same, for the clip. |
| `highlight_video` | views, avg_completion | Same. |
| `carousel` | views, likes | Impressions and the visible reaction. Saves and link clicks need the owner's own analytics. |
| `pdf` | views, link_clicks | Reads and what they led to. |
| `email_digest` | email_open_rate, email_click_rate | Opens and clicks are what an email is for. |
| `post` | views, likes | The two a signed-out viewer can sometimes see. Link clicks are the better number, but only the owner's analytics have them, so they sit in "what a connected source would unlock" below. |
| `other` | views, likes | A safe default. |

Everything else we know about the asset (comments, shares, saves and so on) still comes back as `other_metrics`, so nothing is hidden. The sparkline follows the first headline number that has any history.

## Where the numbers come from

Numbers come from **sources**: small plug-ins that each answer "what can you tell me about this asset?" with either numbers (and when they were read) or a typed reason why not. The first one is `public-page`. It reads only what a signed-out viewer sees on the asset's own link: no logins, no cookies, nothing behind a wall, no getting round bot protection, one request per asset per run, and a plain user agent that names the project and no person. It reads a host's `robots.txt` once per host per run and obeys it.

What that can see in practice:

| Platform | Reads | Does not read |
| --- | --- | --- |
| `youtube` | views from the public watch page, likes when the page shows them | comments, watch time, completion (those need the YouTube API and the owner) |
| `linkedin` | likes and comments from the post's public structured data, when LinkedIn serves it | most of the time LinkedIn's `robots.txt` and login wall mean "not available". Never forced. |
| `website`, `newsletter` | views, likes, comments, shares when the page publishes them as schema.org structured data | open and click rates (private to the sender) |
| `spotify`, `apple_podcasts` | nothing | play counts are not public |
| `instagram`, `tiktok`, `x`, `other` | nothing | no public documented endpoint gives counts without a login or a key |

When a platform can't be read, the answer is "not available" with a reason (`blocked_by_robots`, `no_public_numbers`, `blocked_by_platform`, `not_found`, `rate_limited`, `fetch_failed`, `parse_failed`, `nothing_visible`, `not_implemented`, `not_connected`). The screen turns that into plain words, never a zero.

Metrics can also arrive from the import (the contract's own `metric_snapshots`). Those are treated as a source called `import`.

### When two sources report the same number

Each source has a priority, and the rule is per metric: **the highest priority source that reports a number for that metric wins, and the others are ignored for it.** Connected sources (owner's analytics) outrank the public page, because they're exact where the public page is rounded or delayed. The order today, high to low: `youtube-api` and `linkedin-api` (90, stubs), `unipile` (80), `public-page` (10). A lower source still fills in metrics the higher one doesn't report, so a public like count sits beside the API's watch time. The snapshot records which sources contributed.

## How the time series is kept

- **`metric_snapshots` is the time series** and stays append only: one row per asset per collection run that found something new, with only the metrics that run actually measured (the rest stay `null`, they are not copied forward). A new `source` column says which source(s) wrote it.
- **The asset row holds the latest values.** A run updates a metric only when a source reported it, so a source that stops reporting doesn't blank out an older number. `metrics_updated_at` moves, and so does a new `metrics_source` column. `rank_percentile` and `top_decile` are recomputed (by views, within the same show and kind) after any run that changed something.
- **A run that finds nothing new for an asset writes nothing for it.** If every number a source reported equals what is already stored, there is no snapshot and no update. What is still recorded is the attempt: `metric_status` keeps one row per asset with the last attempt, its outcome and its reason, which is what the screen reads for "we couldn't read this one". That is also how "last checked" differs from "numbers last changed".
- **Re-running is safe.** Snapshots are keyed by asset and the minute they were captured, and written with `ON CONFLICT DO NOTHING`, so the same minute can't double up.
- **`metric_runs`** logs each run: who started it (Cron or a person), counts, and a capped list of what happened to which asset.
- **Change since last time** compares the latest value with the previous snapshot that measured that metric.

## How the collector runs

A Cron Trigger runs hourly (`15 * * * *`) and `POST /analytics/run` does the same on demand for the signed-in tenant (`{ limit }` for a bigger batch, `{ asset_id }` to look at one asset again, no more than once every ten minutes). Each run takes a **batch** of assets that are due (never tried first, then the least recently tried, and only those not tried in the last 20 hours; assets the public page can never read are only retried weekly), 25 per tenant per invocation so it stays inside Worker limits. Sources are called a few at a time. One asset failing, timing out or returning rubbish is recorded and the run carries on. The response says how many are still waiting, so a person can press the button again, and the hourly Cron picks up the rest on its own.

## How a source plugs in

A source is an object with an `id`, a `priority`, the platforms it covers, and `fetch(asset) -> { ok: true, captured_at, metrics } | { ok: false, reason }`. Register it in `src/analytics/registry.ts` and the collector, the routes and the screen pick it up with no other change. Two are stubbed and documented, one is built:

- `youtube-api`: with the channel owner's OAuth, adds watch time, average completion, new followers, impressions and exact comment counts.
- `linkedin-api`: with the page admin's authorisation, adds impressions, link clicks, shares and follower gains.
- `unipile`: **built.** Reads a LinkedIn post through the tenant's own Unipile account. See "Unipile" below.

Credentials for stubs live in Worker secrets, never in code. Unipile is different: each tenant brings their own account, so their credentials are stored per tenant (encrypted), see below. The registry's `connect a source` message points at them.

## Unipile (LinkedIn)

**The model: each tenant has their own Unipile account and connects it themselves.** Two authorisations, both by the tenant: they are signed in to day35 (key or session, which is how the routes find the tenant, never a body field), and they have authorised Unipile to use their LinkedIn account on Unipile's side. We hold no Unipile credential of our own.

**Connecting.** `PUT /analytics/connections/unipile` with `{ "dsn", "api_key", "account_id" }`:

- `dsn` is the host Unipile gave them, like `api1.unipile.com:13111`. It must be a subdomain of `unipile.com` (https only, optional port, no path or user info), so a saved connection can never make the Worker send a tenant's key anywhere else. Anything else is a 400 and no request is made.
- `account_id` is the id of the connected LinkedIn account (letters, numbers, `-` and `_`, 6 to 64 long).
- Before anything is saved there is **one cheap call** to Unipile (`GET /api/v1/accounts/{account_id}` with the key). A rejected key, an unknown account or an unreachable host comes back as a plain message (400, or 502 for Unipile being down) and nothing is saved.
- `GET` says whether a connection exists, its `dsn_host`, `account_id` and `updated_at`. **The API key is never returned, by any route.** `DELETE` disconnects and deletes the stored key.
- Saving also makes every asset that was waiting on a connection due again, so numbers arrive at the next run, not in a week.

**How the key is stored.** In `unipile_connections` (migration `0010`), AES-GCM encrypted with the Worker secret `ANALYTICS_KEY_ENCRYPTION_KEY` (base64 of 32 random bytes, e.g. `openssl rand -base64 32`; CI passes it through when the repo has it). The tenant id is bound in as authenticated data, so a ciphertext copied into another tenant's row won't decrypt. The key is decrypted in memory for a collection run and sent only to the tenant's own Unipile host, in the `X-API-KEY` header, never in a URL. It is never logged or put in an error or a `detail`. Without the secret, `PUT` answers 503 ("not switched on yet") and any connection already saved reads as not connected. Losing or rotating the secret means tenants reconnect.

**Without a connection** the source answers `not_connected` and makes no request, and LinkedIn assets fall back to the public page as before.

**What it reads.** The post's id comes from the asset's LinkedIn link (the number after `activity`, or a `urn:li:ugcPost:` / `urn:li:share:` id). Then `GET {dsn}/api/v1/posts/{post_id}?account_id=...`, one request per asset per run, 8 second timeout, 1 MB cap, redirects not followed.

| Unipile field | Our metric |
| --- | --- |
| `analytics.impressions` when present, else `impressions_counter` | `views` |
| `reaction_counter` | `likes` |
| `comment_counter` | `comments` |
| `repost_counter` | `shares` |
| `analytics.clicks` | `link_clicks` |
| `analytics.followers_gained_from_this_post` | `new_followers` |

A field Unipile leaves out is not measured, never zero. Errors map to the usual reasons: 401 `not_connected` (bad key or disconnected account), 403 `blocked_by_platform`, 404 `not_found`, 429 `rate_limited`, anything else `fetch_failed`, an answer that isn't a post `parse_failed`. Response bodies are never logged or stored.

**Honest caveats.**

- Connecting hands Unipile the creator's own LinkedIn session, so LinkedIn can limit or restrict that account. That is a decision for the account's owner, not a default.
- Unipile is priced per connected account, and the tenant pays it.
- The `analytics` object (clicks, followers gained) is documented without saying whether it exists for anyone's posts or only the connected account's own. Treat `link_clicks` and `new_followers` as possibly missing for other people's posts. The impressions, reaction, comment and repost counters are on the post itself.
- Only LinkedIn is covered. Unipile doesn't support YouTube or X, and Instagram (likes and comments only) is not wired up.
- Not verified against the live service: field names come from Unipile's documentation, and the connection check uses Unipile's account lookup endpoint, which is assumed rather than confirmed. Tests use made up responses.
- There is no connect form on the screen yet, only the API. The screen's empty state for an unconnected LinkedIn post says what to do.

## Where to see it

`GET /analytics/assets` (list, filters `show`, `kind`, `platform`, `has_metrics`, sort by a metric's latest value, by `change` (percent since the previous snapshot) or by date), `GET /analytics/assets/:id` (full series and last attempt), `GET /analytics/sources`, `POST /analytics/run`, `GET|PUT|DELETE /analytics/connections/unipile`, and the MCP tool `get_analytics`. The screen is `/day35/analytics/`, linked from the setup page.

## Out of scope

- Estimating, guessing or back-filling a number. Not read means "not available".
- Anything behind a login, any cookie or session reuse, any attempt to get round robots, rate limits or bot protection.
- Dashboards beyond a list, a sparkline and a change figure (no charts library, no per-audience breakdowns).
- Engagement by person (who liked it). That is `engagements` in architecture.md, a later step on top of Unipile.
- Fixing the importer: re-importing a changed record overwrites the latest values on the asset row with whatever the record says (snapshots are untouched). See "Contract changes I would propose".

## Contract changes I would propose

None are needed to ship this. Two would make it cleaner:

1. A `source` string on each entry of `metric_snapshots` in the Asset record, so imported history carries where it came from (today it shows as `import`).
2. A separate `impressions` metric. `views` means "plays, impressions or reads", which makes a podcast play and a LinkedIn impression look comparable when they aren't.

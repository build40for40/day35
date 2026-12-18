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

Each source has a priority, and the rule is per metric: **the highest priority source that reports a number for that metric wins, and the others are ignored for it.** Connected sources (owner's analytics) outrank the public page, because they're exact where the public page is rounded or delayed. The order today, high to low: `youtube-api` and `linkedin-api` (90), `unipile` (80), `public-page` (10). A lower source still fills in metrics the higher one doesn't report, so a public like count sits beside the API's watch time. The snapshot records which sources contributed.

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

A source is an object with an `id`, a `priority`, the platforms it covers, and `fetch(asset) -> { ok: true, captured_at, metrics } | { ok: false, reason }`. Register it in `src/analytics/registry.ts` and the collector, the routes and the screen pick it up with no other change. Three are stubbed and documented, not implemented:

- `youtube-api`: with the channel owner's OAuth, adds watch time, average completion, new followers, impressions and exact comment counts.
- `linkedin-api`: with the page admin's authorisation, adds impressions, link clicks, shares and follower gains.
- `unipile`: the planned route to LinkedIn when the official API isn't available. It reaches LinkedIn through the user's own session, which carries some risk of LinkedIn restricting the account, so it is a decision for the user, not a default.

Credentials for these live in Worker secrets, never in code. The registry's `connect a source` message points at them.

## Where to see it

`GET /analytics/assets` (list, filters `show`, `kind`, `platform`, `has_metrics`, sort by a metric's latest value, by `change` (percent since the previous snapshot) or by date), `GET /analytics/assets/:id` (full series and last attempt), `GET /analytics/sources`, `POST /analytics/run`, and the MCP tool `get_analytics`. The screen is `/day35/analytics/`, linked from the setup page.

## Out of scope

- Estimating, guessing or back-filling a number. Not read means "not available".
- Anything behind a login, any cookie or session reuse, any attempt to get round robots, rate limits or bot protection.
- Dashboards beyond a list, a sparkline and a change figure (no charts library, no per-audience breakdowns).
- Engagement by person (who liked it). That is `engagements` in architecture.md, later with Unipile.
- Fixing the importer: re-importing a changed record overwrites the latest values on the asset row with whatever the record says (snapshots are untouched). See "Contract changes I would propose".

## Contract changes I would propose

None are needed to ship this. Two would make it cleaner:

1. A `source` string on each entry of `metric_snapshots` in the Asset record, so imported history carries where it came from (today it shows as `import`).
2. A separate `impressions` metric. `views` means "plays, impressions or reads", which makes a podcast play and a LinkedIn impression look comparable when they aren't.

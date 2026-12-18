# Content store ontology and metadata

> **First draft.** Written on Day 35 from the plan and brief discussion, before we've seen the real CMS schema or any real assets. Everything here can change. Treat it as something to react to, not a decision.

## Idea

One `Asset` table with a `kind`, a `stage` and a `parent_id`, rather than a table per format. That covers two things from the plan:

- the raw precursor stage before anything is published (`stage`)
- "resweating" old content, where every derivative points back to its source (`parent_id`)

## Entities

| Entity | What it is | Key fields |
| --- | --- | --- |
| **Asset** | Any file or text: raw recording, transcript, episode, short, carousel, PDF, email digest, post | `kind`, `stage` (raw, edited, scheduled, published), `parent_id`, `source` (Drive, WhatsApp, Frame, upload), `file_ref`, `created_at` |
| **Show** | One of the four podcasts | name, audience, cadence |
| **Episode** | A source recording and what is cut from it | `show_id`, guest, recorded and published dates, transcript asset |
| **Person** | Guest, LP, partner, contractor | role, org, `preferred_channel` (WhatsApp, PDF, email), `last_contacted_at` |
| **Org** | Company or fund | sector, stage |
| **Topic** | Controlled-vocabulary tag, hierarchical | `parent_topic_id`, aliases |
| **Publication** | One asset going out on one platform | `asset_id`, platform, url, `published_at`, status |
| **Metric** | Views, clicks and so on per publication, over time | `publication_id`, date, value |

`Publication` is what powers the "episode missing from YouTube or Spotify" check: every asset that should be out somewhere has a row, and a missing or failed row is visible.

## Tagging per asset

What the metadata agent fills in for each asset:

- **Topics:** 1 to 3 from the controlled list, plus free-text keywords that feed back into the list as suggestions.
- **Mentions:** people and orgs, linked to `Person` and `Org` rather than stored as strings.
- **Evergreen or timely:** drives the "Rerun" news-hook plays.
- **Format fit:** which derivatives make sense (short, carousel, email, PDF summary).
- **Audience fit:** which show and which LP segment it suits.
- **Provenance:** who or what tagged it, and a confidence score. A human confirms anything under a threshold.

## Open decisions

1. **CMS bridge or separate store?** Current lean: a separate store with a sync to the CMS, because the CMS only holds published assets today.
2. **Controlled vocabulary or free tags?** Current lean: start with about 30 curated topics and let the agent propose additions, because free tags drift fast.
3. **Where does `Person` live?** The plan mentions a CRM holding LP preferences. Is there one to integrate with, or do we start our own table?

## Still needed

- A sample of the CMS schema.
- 5 to 10 real assets (a Notion export is enough) to test the tags against actual content.

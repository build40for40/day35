# Content store ontology: the extraction contract

> **First draft, contract version 0.4.** Written on Day 35 before we've seen the real CMS schema or any real assets. Field names, enums and rules can still change, and any change bumps the contract version.

This file is the contract between the content store and whoever (or whatever) extracts data from the CMS into it. An extractor that follows it produces records the store accepts. Where this file says **MUST**, a record that breaks the rule is rejected. **SHOULD** means do it unless you have a reason, and say why.

If you are an AI agent doing the extraction, read [Instructions for the extraction agent](#instructions-for-the-extraction-agent) first, then the record definitions.

## Scope

- The store holds **published assets only**. Drafts, raw files and anything not live on a platform MUST NOT be extracted.
- One asset record is **one published item on one platform**. The same episode on YouTube and on Spotify is two records.
- There are two record types: **Asset** (with its analytics) and **Audience member**. Assets come from the CMS. Audience members come from the CRM or other lists, and this contract covers their shape too.
- The contract is **structure only**. Each tenant (a fund, a network, anyone who publishes) brings its own shows, relationships and topics as data. See [Tenant lists](#tenant-lists). To build a tenant's lists from scratch, for any kind of content, follow [the method](ontology-method.md).

## Conventions

- **Keys** are `snake_case`. Enum values are lowercase `snake_case` strings, exactly as listed.
- **Missing data is `null`**, never an empty string, `0` or a guess. Arrays that have nothing in them are `[]`.
- **Dates and times** are ISO 8601 in UTC, for example `2026-12-17T07:00:00Z`. A date with no time is `YYYY-MM-DD`.
- **Languages** are ISO 639-1 codes (`en`, `fr`, `de`, `es`, `it`). **Countries** are ISO 3166-1 alpha-2 (`FR`, `GB`, `US`).
- **Rates and completion** are decimals from 0 to 1, not percentages.
- **Counts** are integers of 0 or more.
- **Types** below: `string`, `integer`, `number`, `boolean`, `datetime`, `date`, `url`, `enum`, and `[]` for an array.
- **Required** means the key MUST be present and not `null`. Every other key MUST be present and MAY be `null`.

## Record: Asset

### Identity and basics

| Key | Type | Required | Rule |
| --- | --- | --- | --- |
| `id` | string | yes | Stable and unique. Use the CMS id. If the CMS has none, use `<platform>:<platform item id>`. Re-extracting the same item MUST give the same `id`. |
| `title` | string | yes | As published on the platform. |
| `kind` | enum | yes | `episode`, `short`, `highlight_video`, `carousel`, `pdf`, `email_digest`, `post`, `other` |
| `show` | slug | no | The id of one of the tenant's shows, from its [show list](#tenant-lists), for example `example_show`. `null` if the asset belongs to no show. |
| `episode_number` | integer | no | The show's own episode number. For a derivative, copy the source episode's number. `null` otherwise. |
| `language` | enum | yes | `en`, `fr`, `other` |
| `platform` | enum | yes | `youtube`, `spotify`, `apple_podcasts`, `linkedin`, `newsletter`, `website`, `instagram`, `tiktok`, `x`, `other` |
| `url` | url | yes | The public link to this item on its platform. |
| `published_at` | datetime | yes | When it went live. If the platform only gives a date, use `T00:00:00Z`. |
| `parent_id` | string | no | The `id` of the asset this was made from (a short's source episode). `null` for a source asset. The parent MUST also be in the store. |
| `text` | string | no | Transcript or body text, where one exists. |
| `moments` | object[] | yes | Topic-tagged stretches of an `episode`, `short` or `highlight_video`, in order. `[]` if there is no transcript with timestamps. See [Moments](#moments). |

### People and companies

| Key | Type | Required | Rule |
| --- | --- | --- | --- |
| `guest` | string | no | Full name of the guest, as in the CMS. `null` if none. |
| `people_mentioned` | string[] | yes | Full names, deduplicated, excluding the guest and the hosts. |
| `companies_mentioned` | string[] | yes | Company or fund names, deduplicated. |

### Tags

| Key | Type | Required | Rule |
| --- | --- | --- | --- |
| `topics` | object[] | yes | 1 to 3 of `{ "topic": id, "confidence": 0 to 1 }`, ids from the tenant's topic list (see [Topics](#topics)). The topics that are the main thread of the whole asset, not every topic mentioned. A topic MUST NOT appear twice. A sub-topic and its parent MAY both appear. |
| `topic_list_version` | integer | yes | The version of the tenant's topic list the tags were made against, from 1. When the list changes (a split, a new topic) the tenant's version goes up, and the checker lists the assets still on an older one so they can be re-tagged. |
| `sub_kind` | slug | yes | `null`, or a value from the tenant's [sub-kind list](#sub-lists) whose parent is this asset's `kind`. |
| `sub_platform` | slug | yes | `null`, or a value from the tenant's sub-platform list whose parent is this asset's `platform`. |
| `topic_suggestions` | string[] | yes | Topics that fit but aren't in the list, one short phrase each. |
| `keywords` | string[] | yes | Free-text keywords, lowercase, up to 10. |
| `timeliness` | enum | yes | `evergreen`, `timely`, `unknown` |
| `missing_derivatives` | enum[] | yes | Kinds from the `kind` list that would suit this asset but don't exist yet. Only for source assets (`parent_id` is `null`). |
| `audience_segments` | enum[] | yes | The segments it suits, from the `segment` list in the Audience section. |
| `tagged_by` | enum | yes | `human` or `agent` |
| `tag_confidence` | number | yes | The lowest confidence among `topics`, so one doubtful tag shows. `0` for an agent that found no topic, `1` for a human tag. Derived, and the checker rejects a value that doesn't match. |
| `needs_review` | boolean | yes | `true` when `tagged_by` is `agent` and either there are no `topics` or the lowest topic confidence is below `0.7`. |
| `tag_history` | object[] | yes | Changes a person made to the tags, each `{ "at", "by", "moment_start_ms", "from": ids, "to": ids }` (`moment_start_ms` is `null` for the whole asset). The store writes it, so an extractor MUST write `[]`. It is what tells us how often a person overrides a tag. |

### Moments

A moment is a stretch of an episode about one thing, so search can land on the 90 seconds that matter and an agent can pick a clip. Each is `{ "start_ms", "end_ms", "summary", "topics", "clip_worthy" }`.

| Key | Type | Rule |
| --- | --- | --- |
| `start_ms`, `end_ms` | integer | Milliseconds from the start. `end_ms` MUST be after `start_ms`. Moments MUST be in order and MUST NOT overlap. |
| `summary` | string | One plain sentence on what is discussed. |
| `topics` | object[] | 0 to 2 of `{ "topic": id, "confidence": 0 to 1 }`, from the same topic list as the asset. Empty when nothing fits. Be honest about confidence: it is how the store knows what to check. |
| `clip_worthy` | boolean | `true` only for a moment that would stand alone as a short clip: one clear idea, a strong claim or a memorable story. |

Aim for roughly 8 to 15 moments in a 45 minute episode, each at least two minutes, and cover the whole transcript. The store matches moments to its search chunks by time, so a chunk inherits the topics of the moment it falls in. Only audio and video kinds can have moments.

### Analytics

The latest numbers for the asset. Any can be `null` if the platform doesn't give it. Copy numbers from the source and never estimate them.

| Key | Type | Applies to | Rule |
| --- | --- | --- | --- |
| `views` | integer | all | Plays, impressions or reads. |
| `likes` | integer | social, video | |
| `comments` | integer | social, video | |
| `shares` | integer | social, video | |
| `saves` | integer | social | |
| `link_clicks` | integer | posts, emails, carousels | |
| `watch_time_sec` | integer | audio, video | Total seconds consumed. |
| `avg_completion` | number | audio, video | 0 to 1. |
| `new_followers` | integer | video, posts | Followers or subscribers gained that the platform attributes to this item. |
| `email_open_rate` | number | email digests | 0 to 1. |
| `email_click_rate` | number | email digests | 0 to 1. |
| `rank_percentile` | number | all | 0 to 100, rank within the same `show` and `kind`. Computed by the store, not extracted. |
| `top_decile` | boolean | all | `true` when `rank_percentile` is 90 or more. Computed by the store, not extracted. |
| `metrics_updated_at` | datetime | all | When the source last refreshed these numbers. Required if any metric is not `null`. |

**History.** Each refresh is also kept as one entry in `metric_snapshots`, an array of objects with `captured_at` (datetime) and any of the metric keys above. Do not overwrite old snapshots.

## Record: Audience member

Every person has a `segment` and, for some segments, a `status`.

| Segment | `status` |
| --- | --- |
| `lp` | required: `current` or `potential` |
| `founder` | required: `current` or `potential` |
| `talent` | required: `current` or `potential` |
| `partner` | not used. Use `partner_type` instead. |
| `journalist_pr` | `null` |
| `phd` | `null` |
| `industry_head` | `null` |
| `enthusiast` | `null` |

`enthusiast` means people from industry who are interested in tech and the new frontier.

### Fields for everyone

| Key | Type | Required | Rule |
| --- | --- | --- | --- |
| `id` | string | yes | Stable and unique. |
| `name` | string | no | Full name, so a guest can be matched to a member. `null` if unknown. |
| `linkedin_url` | url | no | Their public LinkedIn profile. Also a match key. |
| `sub_segment` | slug | yes | `null`, or a value from the tenant's sub-segment list whose parent is this member's `segment`. |
| `segment` | enum | yes | `lp`, `founder`, `talent`, `partner`, `journalist_pr`, `phd`, `industry_head`, `enthusiast` |
| `status` | enum | see above | `current`, `potential` |
| `role` | string | no | |
| `organisation` | string | no | |
| `city` | string | no | |
| `country` | string | no | ISO 3166-1 alpha-2. |
| `languages` | string[] | yes | ISO 639-1 codes. |
| `topics` | string[] | yes | Topics they care about, from the same tenant topic list as assets. |
| `preferred_channel` | enum | no | `email`, `whatsapp`, `pdf`, `linkedin`, `other` |
| `relationship_to_tenant` | slug[] | yes | How they relate to the tenant: ids from the tenant's [relationship list](#tenant-lists), for example `lp` or `co_investor`. `none` means no relationship and cannot be combined with another. |
| `last_contacted_at` | datetime | no | |
| `can_amplify` | boolean | yes | `true` if they run a podcast, newsletter or channel others follow. |
| `owned_channels` | object[] | yes | Each is `{ "type": "podcast" or "newsletter" or "youtube" or "social", "name": string, "audience_size": integer or null }`. |
| `consent` | enum | yes | `opted_in`, `legitimate_interest`, `opted_out`, `unknown`. Anyone `opted_out` MUST NOT be contacted. |

### Fields by segment

All of these MUST be present when the segment applies and MAY be `null`.

**`partner`**

| Key | Type | Rule |
| --- | --- | --- |
| `partner_type` | enum | `team_partner` (a partner on the tenant's own team, who may also host its shows) or `other_partner` (external VCs and co-investors). Required. |
| `stage_focus` | enum[] | `pre_seed`, `seed`, `series_a`, `later` |
| `ticket_min`, `ticket_max` | integer | In euros. |
| `geography_focus` | string[] | Country codes or regions. |
| `sectors` | string[] | Sectors they back. |
| `open_to_co_invest` | boolean | |
| `media_activity` | string[] | Podcasts, talks, newsletters. |

**`lp`**

| Key | Type | Rule |
| --- | --- | --- |
| `lp_type` | enum | `angel`, `operator_investor`, `impact_investor`, `exited_founder`, `institution`, `other` |
| `sectors` | string[] | Sectors they invest in. |
| `other_fund_commitments` | string[] | Other funds they are an LP in. |
| `overlapping_investments` | string[] | Direct investments that overlap with the tenant's portfolio. |
| `board_roles` | string[] | Board and ecosystem roles. |

**`founder`**

| Key | Type | Rule |
| --- | --- | --- |
| `company` | string | |
| `company_sector` | string | |
| `stage` | enum | `idea`, `pre_seed`, `seed`, `series_a`, `later` |
| `raising` | boolean | |
| `technical_background` | enum[] | `phd`, `researcher`, `engineer`, `other` |
| `prior_exits` | integer | |
| `in_portfolio` | boolean | `true` if their company is in the tenant's portfolio. |
| `us_expansion_planned` | boolean | |

**`journalist_pr`**

| Key | Type | Rule |
| --- | --- | --- |
| `outlet` | string | Outlet or agency. |
| `beat` | string[] | Topics they cover. |
| `outlet_reach` | integer | |
| `past_coverage` | url[] | Links to their past coverage of the tenant. |
| `press_preferences` | string[] | For example embargo or release format. |

**`talent`**

| Key | Type | Rule |
| --- | --- | --- |
| `skill_area` | string | |
| `seniority` | enum | `junior`, `mid`, `senior`, `lead`, `executive` |
| `current_employer` | string | |
| `open_to_roles` | enum | `yes`, `no`, `unknown` |
| `source` | string | How they entered the pool: a guest, a founder's team, an event. |

**`phd`**

| Key | Type | Rule |
| --- | --- | --- |
| `field` | string | |
| `research_topic` | string | |
| `institution` | string | |
| `year_of_study` | integer | |
| `startup_interest` | enum | `none`, `curious`, `spinout` |

**`industry_head`**

| Key | Type | Rule |
| --- | --- | --- |
| `company` | string | |
| `sector` | string | |
| `seniority` | enum | `director`, `vp`, `c_level` |
| `could_be` | enum[] | `customer`, `partner`, `guest` |

**`enthusiast`**

| Key | Type | Rule |
| --- | --- | --- |
| `industry` | string | |
| `topics_followed` | string[] | |
| `found_us_via` | string | The asset id or platform. |
| `engagement` | enum[] | `subscriber`, `listener`, `event_attendee` |

The fields for `journalist_pr`, `talent`, `phd`, `industry_head` and `enthusiast` are a first guess with no sample data behind them.

### Personal data

- Audience records are personal data. Store only the keys above. **Do not extract or store email addresses, phone numbers, home addresses or any key not listed here.**
- `name` and `linkedin_url` are the only personal identifiers allowed, because without them a guest can't be matched to a member. They are public professional details and not contact data.
- Real audience data never goes in this repository, which is public. Only the shape does.

## Tenant lists

Three lists, plus the optional [sub-lists](#sub-lists), belong to each tenant, not to the contract. The contract fixes their shape and every id is a lowercase slug. The values are the tenant's data: they come from a seed when the tenant is set up, and the tenant can change them later.

| List | Record | Used by |
| --- | --- | --- |
| Topics | `{ "id", "parent_id", "label_en", "label_fr", "belongs", "not_belongs" }` | `topics` on assets, moments and audience members |
| Shows | `{ "id", "label", "language" }`, with `language` from the asset `language` list | `show` on assets |
| Relationships | `{ "id", "label" }` | `relationship_to_tenant` on audience members |

Ids MUST be unique within a list. A relationship list SHOULD include `none`, the one id the contract gives a meaning: no relationship.

A seed is a folder `seeds/<tenant>/` with one JSON file per list, `topics.json`, `shows.json` and `relationships.json`, each an array of records in the shapes above. [`seeds/ovni/`](../seeds/ovni) and [`seeds/40for40/`](../seeds/40for40) are examples, and [the method](ontology-method.md) says how a new one is made. A test checks that every seed folder is valid. For instance:

```json
[{ "id": "example_show", "label": "Example Show", "language": "en" }]
```

### Topics

A topic is a record rather than a label. The `belongs` and `not_belongs` lines are what the agent reads to decide, so they matter more than the name. `not_belongs` is `null` when there is nothing to warn about. Some topics are easy to over-apply (a broad theme that fits almost any interview), and their `not_belongs` line says when not to use them, so read it before tagging.

`parent_id` is `null` for a top-level topic. A sub-topic names its parent, the parent MUST be top-level, and so topics go two levels deep at most.

### Sub-lists

Kinds, platforms and audience segments are fixed lists in the contract, because rules key off them (an email digest has email rates, an LP has LP fields). A tenant can still narrow them with its own sub-values, in `sub-kinds.json`, `sub-platforms.json` and `sub-segments.json` in its seed folder: `{ "id", "parent", "label" }`, where `parent` MUST be a value of the fixed list. An asset's `sub_kind` and `sub_platform`, and an audience member's `sub_segment`, are `null` or one of these, and the checker rejects one whose parent is not the record's own value.

### Splitting a topic that is too broad

The same rule applies to every tag list: when a tag is too broad to be useful, it grows sub-tags. Topics are the live case. Four tests say a topic is too broad, and it is flagged when two of them fail. The numbers are first guesses, kept in one place in the code so they can be calibrated on real extractions, like the `0.7` review threshold.

| Test | Fails when |
| --- | --- |
| Reach | The topic is on more than 15% of moments, or on more than half of all assets. |
| Mixed | An agent reading what the topic covers finds several different things, not one. |
| Hesitation | More than a third of its uses are below `0.7` confidence. |
| Overrides | More than a quarter of its uses were later removed by a person, from `tag_history`. |

A flagged topic gets a split proposal, a `topic_proposal` record (`packages/ontology/schema/topic-proposal.schema.json`): the parent, at least two children each with the full topic record and example asset ids, which tests flagged it, and `status` (`proposed`, `approved` or `rejected`) with who decided and when. **A person approves every split**, an agent never applies one. A sub-topic needs at least 5 items in at least 2 assets, or it is too narrow to be worth having, and a topic used fewer than 3 times in a quarter is a candidate to merge back.

The parent stays a real topic, so searching for it includes its children. After a split, items tagged only with the parent are the ones still to sort, and the checker lists them. Approving a split raises the tenant's topic list version, which is how `topic_list_version` shows which assets to re-tag.

## Instructions for the extraction agent

You extract records from the CMS (and the CRM, for audience members) into the store. Follow these rules exactly.

1. **Read first.** Treat this file as the only source of truth for keys, types and enum values. If something isn't described here, don't invent a key for it.
2. **Read only.** You MUST NOT change anything in the CMS or CRM.
3. **Published only.** Skip anything not live on a platform. Count what you skip and why.
4. **One record per item per platform.** If the CMS has one episode with several platform links, emit one Asset per link, each with its own `url` and `platform`, and link derivatives to the source with `parent_id`.
5. **Never fabricate.** If a value isn't in the source, use `null` (or `[]` for arrays, `unknown` where an enum offers it). A missing value is correct. A guessed one is a defect. Never estimate analytics.
6. **Use exact values.** Enums are matched exactly as listed. Normalise dates, languages, countries and rates as in Conventions. If a source value maps to no enum value, use `other` where it exists, otherwise `null`, and note it in the report.
7. **Tags.**
   - Pick `topics` only from the tenant's topic list, each with its own honest `confidence` between 0 and 1. If the list doesn't exist yet or nothing fits, leave `topics` as `[]` and put your proposals in `topic_suggestions`. Prefer a sub-topic over its parent when one clearly fits.
   - Set `topic_list_version` to the version of the list you used.
   - Set `tagged_by` to `agent`, `tag_confidence` to the lowest topic confidence (`0` with no topics) and `needs_review` to `true` below `0.7` or with no topics.
   - Use `sub_kind` and `sub_platform` only from the tenant's sub-lists, otherwise `null`.
   - Take names of people and companies from the text, don't infer them.
8. **Language.** Set `language` from the content itself, not the show. A show's `language` in the tenant's list is a hint, but check. Don't translate titles or text.
9. **Stable ids.** Extracting the same item twice MUST give the same `id`, so the store can update rather than duplicate.
10. **Computed fields.** Don't fill `rank_percentile` or `top_decile`, and write `tag_history` as `[]`. The store computes them.
11. **Personal data.** Follow "Personal data" above. If a source field holds an email, phone or address, leave it out.
12. **Output.** Write JSON Lines, one record per line, with a `record_type` of `asset` or `audience_member` and the contract version, for example `{"contract_version": "0.4", "record_type": "asset", ...}`.
13. **Report.** After every run, report: records written per type, records skipped with a reason for each, CMS fields you could not map to any key, enum values you had to map to `other`, and records with `needs_review` set. Do not hide problems to make the run look clean.
14. **When in doubt, stop and ask.** If the CMS structure contradicts this contract (for example no way to tell published from draft), report it and don't guess.

## The automatic checker

This document is enforced by code in [`packages/ontology`](../packages/ontology): typed schemas (Zod), JSON Schema files in `packages/ontology/schema/`, and a validator. The two always change together and share the contract version. If they disagree, the document is wrong or the code is, and either way it's a bug to fix.

Check an extraction before loading it:

```bash
pnpm --filter @day35/ontology validate path/to/records.jsonl \
  --topics seeds/<tenant>/topics.json --shows seeds/<tenant>/shows.json --relationships seeds/<tenant>/relationships.json
```

Each list flag takes one of the tenant's list files and checks the records against it. Three more flags check the tag hierarchy: `--sub-kinds`, `--sub-platforms` and `--sub-segments` take the tenant's sub-lists, `--topic-version <n>` lists assets tagged against an older topic list, and `--broadness` (with `--topics`) prints which topics are too broad, which are too narrow, and how many tags are still to sort after a split. The checker exits 1 if any record breaks the contract, names the failing line and field, and lists the assets that need a human review. The extraction agent MUST run it on its output and include the result in its report.

## CMS mapping

Not written yet. It needs a sample of the CMS schema. The first extraction run should produce a table of each CMS field and the contract key it maps to, for review before anything is loaded.

## Open questions

1. Separate store with a CMS sync, or a bridge into the CMS?
2. Who signs off a tenant's topic list, and how a tenant adds a topic. The method proposes one named owner and a proposed diff for every change, see [Govern it](ontology-method.md#7-govern-it).
3. Is there a CRM to hold audience data, or do we start our own?
4. Which platforms can we pull analytics from first, and how often?
5. Is `0.7` the right review threshold for agent tags?
6. Should audience segments and topic languages become tenant lists too? See [Known limits](ontology-method.md#known-limits).

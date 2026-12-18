# Plays: how the product shows up

> **Day 35, first cut.** This is the layer on top of the store: what the host actually sees every morning. It starts empty: plays appear once a morning run saves them, in D1 for each tenant. The store ([ontology.md](ontology.md)), the tables, auth and the MCP server ([architecture.md](architecture.md)) belong to Samira and Ben, and this layer plugs into them without changing them.

## The idea

The host already makes plenty of good content. What's missing is sweating it: the old photo that fits Demo Day again, the two-year-old clip the news has just proven right, the LP who was at Slush with you last year. So the product is one message every morning, made of up to 3 **plays**:

- **Why now:** a date coming up, a news story, a gap, or a person worth reconnecting with
- **What to sweat:** one asset from the store, down to the clip
- **Who and where:** a few actions along the reach dial (1:1, group, newsletter, public), each with a draft for that channel

The host is the only user. They pick what to send, copy the draft, send it from their own WhatsApp, email or LinkedIn, and tick it off. Nothing is sent for them, and nobody else signs up.

### Every day, on a ladder

The message goes out every morning so the habit sticks and silence never looks broken. It sends the highest rung it can fill:

1. `timely`: an occasion, a news hook or a reconnect
2. `fresh`: the newest content isn't out everywhere yet
3. `evergreen`: a top-decile asset that hasn't been reposted in a while
4. `caught_up`: everything really is out, enjoy the quiet

### The reach dial

A WhatsApp to one LP before Slush is content marketing too, just 1:1. So every action has a `reach` (`one_to_one`, `group`, `newsletter`, `public`) and a `channel`, and a play mixes them. A collab post is a follow-up to a reconnect (`follows`), because it only happens if the other person says yes.

## How it runs

```mermaid
flowchart LR
  Cron[Claude scheduled task, 6:00 London] --> Skill[Noon Post skill]
  Skill -->|search_content, list_gaps, find_amplifiers| Store[(Store MCP, Ben)]
  Skill -->|list_occasions, list_plays| Plays[Plays routes]
  Skill -->|web search| News[Today's news]
  Skill -->|execute: day35.savePlays| Plays
  Skill --> Push[Notification on the phone]
  Push --> Page[Play page /day35/plays/]
  Page -->|tick off, skip with a reason| Plays
```

- **The brain is Claude.** The playbook is a skill, [`skills/noon-post/SKILL.md`](../skills/noon-post/SKILL.md), run by a Claude scheduled task. The task's notification is the morning message, so we don't build push, WhatsApp or email, and the host can reply in the same conversation to steer it. Our users already live in Claude and ChatGPT, so this fits them.
- **The API holds no LLM.** It stores plays, lists occasions and records what the host did.
- **The Play page** at `/day35/plays/` is where the notification's link lands, built for a few taps, not reading. It opens on the top play: a card with the asset's picture and the headline, then its moves, each a draft shaped like its app (WhatsApp, LinkedIn, email, newsletter, call) with one button that copies it, opens the app and marks it sent, with Undo. A follow-up appears once the move it follows is sent. When a play's moves are all sent the next play comes up, and when everything's out you get the high five. The other plays wait as small "up next" cards, the reasoning hides behind "why?", and Bench skips a play, with an optional reason. `?date=` picks a day and `?id=` opens on one play.

## Routes

Under `/day35/api`. Everything is scoped to one tenant (`callerFor` in `workers/api/src/plays/routes.ts`). An API key or a session cookie is a real tenant, with its plays in D1. `Bearer <PLAYS_TOKEN>` saves to one shared in-memory tenant, for running the playbook by hand, and anyone else reads and ticks that one. It starts empty. A bad key is a 401, never the shared tenant.

| Route | Does |
| --- | --- |
| `GET /plays?date=YYYY-MM-DD` | The day's plays (default today in London), plus the `notification` to push: the top headline, how many more, and the page link |
| `GET /plays?asset_id=` | Every play that used an asset, for the cooldown check |
| `GET /plays/:id` | One play |
| `POST /plays` | Saves a morning run of 1 to 3 plays. Rerunning a day replaces the plays nobody has touched. Needs an API key, a session, or `PLAYS_TOKEN` for the shared in-memory tenant. |
| `PATCH /plays/:id` | `{ "status": "done" }`, `{ "status": "open" }` or `{ "status": "skipped", "reason": "posted_recently" \| "wrong_tone" \| "not_relevant" \| "no_time" \| "other", "note"? }` |
| `PATCH /plays/:id/actions/:actionId` | `{ "status": "done" \| "open" \| "skipped", "outcome"?: "replied" \| "no_reply" }`. A play turns done once any action on it is sent. |
| `GET /occasions?within_days=30` | Occasions coming up |

The request shapes are Zod schemas in `workers/api/src/plays/schema.ts`, and the store sits behind the `PlayStore` interface in `store.ts`.

### Tools for the MCP server

Thin wrappers over the routes above, beside the store's: the read tools `list_occasions` and `list_plays`, and `day35.savePlays` and `day35.skipPlay`, which a script runs through the `execute` tool. Their input schemas come straight from the Zod schemas.

## Tables

In D1, from `workers/api/migrations/0006_plays.sql`, behind the `PlayStore` interface: `D1PlayStore` (`d1-store.ts`) for real tenants, `MemoryPlayStore` for callers without a key. Ids for assets and audience members are the contract's ids, without foreign keys, so plays survive a re-import.

| Table | Columns |
| --- | --- |
| `plays` | `id`, `tenant_id`, `run_date`, `rank`, `rung`, `headline`, `why_now`, `trigger_kind`, `trigger_label`, `trigger_url`, `trigger_date`, `asset_id`, `asset` (JSON copy of what the page shows, so a play still reads well if the asset changes), `status`, `skip_reason`, `skip_note`, `created_at`, `updated_at` |
| `play_actions` | `id`, `tenant_id`, `play_id`, `ordinal`, `reach`, `channel`, `audience_label`, `audience_member_id`, `segment`, `audience_size`, `why`, `draft`, `follows` (an action id), `status`, `outcome`, `updated_at` |
| `occasions` | Recurring dates worth sweating content for (Demo Day, Slush, the fund's birthday). Not the contract's `moments`, which are tagged stretches of an episode. `id`, `tenant_id`, `name`, `next_date`, `lead_days`, `topics` (JSON), `asset_ids` (JSON), `audience_member_ids` (JSON), `notes` |

When an action is marked sent to a person, that should also write the store's `last_contacted_at` (Ben's `day35.logContact`), so the relationship tracker fills itself in.

## Not real yet

- **No seeded data.** The store starts empty, and plays appear only when a morning run saves them. The made-up runs and occasions in `workers/api/src/plays/test-fixtures.ts` are for the tests only.
- **Callers without a key.** They share one in-memory store, so those plays and ticks reset when the isolate restarts. A key or session gets the tenant's own plays in D1.
- **Occasions.** A tenant's `occasions` table starts empty, and there's no route to add one yet.

## Open

- Where do occasions come from for a new tenant: typed in, read from their calendar, or suggested from past posts that clustered around a date?
- Who was at an event with the host: photo tags, calendar invites, or the host saying so?
- Should "They replied" feed `audience_topics` weights, like engagement does in the architecture's feedback loop?

## Feedback

The host's corrections stick in three places (see `skills/noon-post/evals/README.md`):

- **Notes** (`play_notes`, `GET/POST /plays/notes`, `DELETE /plays/notes/:id`, MCP `list_notes`, and `day35.addNote` and `day35.forgetNote` through `execute`): what this host told the brain, read first every morning. The Play page saves one from "Why?" and from the finish screen.
- **Checks** (`workers/api/src/plays/checks.ts`): every `POST /plays` returns `checks`, lessons the run breaks. The playbook fixes every `fix` and saves again.
- **Evals** (`skills/noon-post/evals/`): one case per lesson, with the run the host rejected, which the API's tests still expect the checks to catch.

A remix sets `cover` (what they'll post) and `made_from` (the originals), and a public action lists who to tag in `mentions`. A follow-up asking people to engage `follows` the public post and puts `{link}` in its draft. The page unlocks it once the post is sent, asks for the link once and fills it in, saved on the post's action as `link`.

## The Noon Post

The daily run is called the Noon Post, a name of its own so "run my Noon Post" never reads as a general request. Claude on the web, on a phone and in scheduled tasks has no local skills, so the MCP server serves the playbook: the `get_noon_post` tool and the `noon_post` prompt return `skills/noon-post/SKILL.md`, and the server's instructions tell Claude to call it whenever the host says "Noon Post". `workers/api/src/mcp/playbook.ts` is a copy made by `pnpm --filter api playbook`, and a test fails while it differs from the skill.

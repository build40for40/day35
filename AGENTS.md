# Day 35

Day 35 of 40 for 40, built live on Twitch on Friday 18 December 2026. The problem is "Amplifying a VC podcast network", from Arnaud, General Partner at OVNI Capital. Work is tracked on the Superthread `day35` board.

- **Form factor:** a morning notification from a Claude scheduled task, linking to a Play page on the web. See `docs/plays.md`.
- **Live at:** https://build40for40.com/day35/.
- **Licence:** MIT (`LICENSE`).

Shared 40 for 40 context, services and rules live in `../AGENTS.md`.

## Layout

A pnpm workspace, so the day can add artifacts without restructuring.

- `apps/landing`: the landing page. Plain HTML in `public/day35/`, including the Play page at `public/day35/plays/`, served as static assets by a Cloudflare Worker named `day35`. The folder is named after the URL path so the files match it.
- **The setup page** at `apps/landing/public/day35/start/` is where sign-in lands. It asks the questions in `workers/api/src/onboarding/questions.ts` one at a time, with free-form answers and a button that transcribes speech in the browser (Web Speech API), and saves each to `PUT /day35/api/onboarding/answers/:question`. Then it hands over to Claude: add the MCP URL as a connector, say "Set up my day35 space", and watch a checklist tick off from the `setup` counts on `GET /day35/api/me` as Claude fills the space in. Signing out still returns to `/day35/plays/`.
- **Members:** whoever makes a space owns it (the WorkOS `admin` role on its organization), and only they see `apps/landing/public/day35/members/`. There they list and remove members and make one-time invite links that last 7 days, to share on WhatsApp or anywhere. A link lands on `apps/landing/public/day35/join/`, and signing in from it joins that space as a `member` (code in `workers/api/src/members/`). Invites live in D1, memberships in WorkOS. The owner can also ask Claude to do all of this through the MCP member tools (`workers/api/src/mcp/members.ts`), which check with WorkOS on every call that the signed-in user owns the space, and refuse API keys.
- **Spaces:** one person can be in several spaces (their own, and any they were invited to). `last_spaces` in D1 remembers the one they used last, and signing in opens it while they're still a member. `GET /day35/api/spaces` lists theirs and `POST /day35/api/spaces/:id` moves the session, through `spaces.js`, a picker the setup, Members and Play pages show under their header for anyone in more than one. The MCP sign-in page asks which space a connector should open. If WorkOS answers sign-in with `organization_selection_required`, the API picks the last space and finishes it (`workers/api/src/auth/spaces.ts`).
- `workers/api`: the API, a Cloudflare Worker named `day35-api` at `build40for40.com/day35/api/*`. It answers `GET /day35/api/health` and the plays routes in `src/plays/` (see `docs/plays.md`), which keep a tenant's plays in D1. Callers without a key share one in-memory store that starts empty. Its `queue` consumer and a daily Cron at 04:30 UTC run `src/pipeline/`, which turns imported rows into works, chunks, summaries, topics and vectors, and recomputes ranks. Tests sit beside the source (`src/index.test.ts`, `src/plays/plays.test.ts`) and run in workerd through `@cloudflare/vitest-plugin`.
- **The MCP server** is at `https://day35.build40for40.com/mcp` (Streamable HTTP, stateless, code in `workers/api/src/mcp/`), on the `day35-api` Worker's own subdomain. It serves one tenant's store, plays and onboarding reads as read-only tools, and every write through a single `execute` tool that runs the agent's script against `day35.*` in a Dynamic Worker (the `LOADER` binding) with no network, plus an `onboard` prompt that sets a creator up by asking them the setup questions. Add the URL as a connector in Claude (claude.ai, Desktop, Code: `claude mcp add --transport http noonshot https://day35.build40for40.com/mcp`, then `/mcp` to sign in) and sign in with AuthKit: `@cloudflare/workers-oauth-provider` is the authorization server, with its grants in the `OAUTH_KV` namespace (`day35-oauth`), and the grant carries the tenant (`src/mcp/oauth.ts`, `src/mcp/signin.ts`). Scripts and the CMS bridge send an API key instead (make one signed in with `POST /day35/api/keys`) as `Authorization: Bearer d35_...`, which works on the new URL and on the old `https://build40for40.com/day35/api/mcp`, which takes keys and the session cookie only. The `mcp-server` skill in `../.claude/skills/` explains the pattern.
- `packages/ontology`: the machine-checkable version of `docs/ontology.md`, the extraction contract. Zod schemas, JSON Schema files, a validator and a CLI (`pnpm --filter @day35/ontology validate <file.jsonl>`). The document and the code change together.
- `docs/ontology-method.md`: how to build an ontology for any tenant's content, from first principles, with what we need from a tenant to onboard. `seeds/<tenant>/` holds each tenant's lists (`ovni`, and a starter for `40for40`), and `pnpm --filter @day35/ontology brief` turns a topic list into the tagging brief an agent reads.
- `packages/chunker`: splits a work's text into a header and passages, with character positions always and timings only when the text has them.
- `packages/enrich`: Voyage embeddings and reranking, TypeSafe judgments (chunk topics, work matching) and Haiku chunk summaries, used by the ingest pipeline and search.
- `e2e/smoke`: a fake tenant fixture and a script that loads it into the live API and runs searches. See its README.
- `skills/noon-post`: the Noon Post, the playbook the daily Claude scheduled task runs ("Run my Noon Post"). The MCP server serves it as `get_noon_post`, from a copy made by `pnpm --filter api playbook`. It decides what to sweat, who to tell and drafts every message, then saves plays through the API.
- `apps/`, `workers/` and `packages/`: where the day's other apps, Workers and shared code go.

`pnpm-workspace.yaml` lists the packages, the only lockfile is the root `pnpm-lock.yaml`, and the pnpm version is pinned in the root `package.json`. Run `pnpm install` from the root and `pnpm --filter <package> add <dep>` to add a dependency. Never npm or yarn, and never a `package-lock.json`. A new dependency with an install script needs an entry under `allowBuilds` in `pnpm-workspace.yaml`.

## Commands

- `pnpm dev`: the landing page at http://localhost:8787/day35/ (plays at `/day35/plays/`) and the API at http://localhost:8788/day35/api/health. If the two wranglers clash on startup, run `pnpm --filter api dev` and `pnpm --filter landing dev` separately.
- `pnpm typecheck` and `pnpm test`: across every package.
- `pnpm --filter api types`: regenerate `worker-configuration.d.ts` after changing `workers/api/wrangler.jsonc`.
- `pnpm run deploy`: deploy the API, then the landing page, as the `40for40` wrangler profile. CI does this on every push to `main`.
- Run wrangler as `pnpm --filter <package> wrangler <args>`, never `npx wrangler`.

## CI and CD

`.github/workflows/ci.yml` runs on every PR and every push to `main`. The `check` job typechecks, tests and dry-runs both Workers, then comments a preview link for the landing page. Only the page gets a preview, so API calls from a preview link hit the live API. Pushes to `main` deploy the API first and the landing page second, so the page never calls a route that isn't live. Deploys use the `CLOUDFLARE_API_TOKEN` organisation secret, and no Worker secrets travel through CI yet.

`main` has the "main: require CI" ruleset, which requires `check`, so every change reaches `main` through a PR with `gh pr merge --auto --squash`.

## The problem

A VC fund's podcast network makes strong content with great guests, but distribution and amplification are weak. There is no automatic newsletter or weekly roundup, LinkedIn posting is ad hoc, files are scattered across Drive, WhatsApp and Frame, and some episodes were never published. (Summarised from the plan and brief page; replace with Arnaud's own words if he gives them.)

## What we're building

An amplification system for people who publish content and have a network that can boost it. The first piece is a content store (the "brain"), with agents for publishing and amplification on top later.

- **Multi-tenant:** the system is published openly, and everyone who signs up gets their own space, so it needs auth from the start.
- **Each tenant shapes the ontology:** whoever signs up informs the structure of what gets stored, so it can't be one fixed schema for everyone.
- **A bridge in:** each tenant adds content from their own system through some kind of bridge. It will probably look much the same for everyone.
- **Content to distribute:** a tenant's list of content that still needs distributing, or that's already out with links to it.
- **Amplifiers:** a tenant's list of people who can help amplify what they post.

## Decided

- One API Worker (`workers/api`) in front of the store, beside the landing page.
- Auth is WorkOS AuthKit on the shared app, with one WorkOS organization per tenant.
- The form factor: Claude is the brain and the notification (a scheduled task running `skills/noon-post`), and the API plus the Play page hold no LLM. The host is the only user, and nothing is ever sent for them.

- Search embeds and reranks with Voyage AI (`voyage-4`, `rerank-3`) over Vectorize and D1 FTS5. TypeSafe makes the judgments (chunk topics, which platform copies are one work), and Claude Haiku 5.5 summarises chunks no moment covers. These models only index content in the ingest pipeline; nothing the host reads comes from an LLM in the API.
- The contract is structure only: no tenant's data lives in `packages/ontology` or `docs/ontology.md`. Starter values are a tenant seed in `seeds/<tenant>/`.
- The store is built in phases by parallel agent sessions, per the build plan in `docs/architecture.md`. Every session starts from the latest `main` and checks open PRs before touching anything.

`docs/architecture.md` is the current proposal for storage (D1, agreed in principle), search, the import bridge, the tables, chunking, the processing queue and the API's routes and agent tools. Not decided yet, so don't build ahead of them: the database structure and the ontology (Samira owns both, see `docs/ontology.md`). The plays layer in `docs/plays.md` is Lawrence's, and Ben owns auth and the MCP server.

## From the brief and plan

From the "day 35 - plan and brief" page on Superthread.

- **The real bottleneck is distribution and amplification**, "70% of the game". Arnaud would fix the long tail first: assets aren't sweated enough. Resweating the top 10% is worth more than the other 90% (a new YouTube title once brought another 100,000 views).
- **Workflow is the other mess:** files across Drive, WhatsApp and Frame, contractors who don't update Notion, an episode missing from YouTube or Spotify for 15 episodes. Nobody but the host manages the full loop, and publishing is the painful part, not editing.
- **Audience:** four podcasts (Omni, Fault Line, a mainstream show and a fourth), a 10,000 person newsletter, about 200 LPs, a 50 person group and the wider ecosystem. Only podcast views are tracked, and the LP WhatsApp group is one to many.
- **The brain:** takes any input (a dropped file, a WhatsApp forward) and categorises and labels it. The current CMS only holds published assets, so a raw-file stage or a separate database with a two-way bridge came up. Published CMS content would inform the ontology.
- **Ideas on top:** Rerun (watch the news and prompt reposts of old clips or tell the right LPs), a relationship tracker (last contact with each LP or partner), preset plays (a news hook, an LP not contacted lately), semantic search over the brain, repurposed formats (shorts, carousels, PDF summaries, email digests), a dashboard of missing streaks with draft guest emails, payment gating (contractors get paid once the asset is live everywhere) and invoicing per podcast.
- **Next steps from the session:** focus on amplification, build the content store with metadata and then agents on top, decide CMS bridge versus a separate database, add content preferences to the CRM, and understand the CMS structure and the contact data available.

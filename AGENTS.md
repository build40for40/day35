# Day 35

Day 35 of 40 for 40, built live on Twitch on Friday 18 December 2026. The problem is "Amplifying a VC podcast network", from Arnaud, General Partner at OVNI Capital. Work is tracked on the Superthread `day35` board.

- **Form factor:** TBC.
- **Live at:** https://build40for40.com/day35/.
- **Licence:** MIT (`LICENSE`).

Shared 40 for 40 context, services and rules live in `../AGENTS.md`.

## Layout

A pnpm workspace, so the day can add artifacts without restructuring.

- `apps/landing`: the landing page. Plain HTML in `public/day35/`, served as static assets by a Cloudflare Worker named `day35`. The folder is named after the URL path so the files match it.
- `apps/`, `workers/` and `packages/`: where the day's other apps, Workers and shared code go.

`pnpm-workspace.yaml` lists the packages, the only lockfile is the root `pnpm-lock.yaml`, and the pnpm version is pinned in the root `package.json`. Run `pnpm install` from the root and `pnpm --filter <package> add <dep>` to add a dependency. Never npm or yarn, and never a `package-lock.json`. A new dependency with an install script needs an entry under `allowBuilds` in `pnpm-workspace.yaml`.

## Commands

- `pnpm dev`: the landing page at http://localhost:8787/day35/.
- `pnpm run deploy`: deploy the landing page as the `40for40` wrangler profile. CI does this on every push to `main`.
- Run wrangler as `pnpm --filter landing wrangler <args>`, never `npx wrangler`.

## CI and CD

`.github/workflows/ci.yml` runs on every PR and every push to `main`. PRs get a preview link in a comment once the Worker exists, which is after the first deploy. Pushes to `main` deploy the landing page. Deploys use the `CLOUDFLARE_API_TOKEN` organisation secret.

## The problem

A VC fund's podcast network makes strong content with great guests, but distribution and amplification are weak. There is no automatic newsletter or weekly roundup, LinkedIn posting is ad hoc, files are scattered across Drive, WhatsApp and Frame, and some episodes were never published. (Summarised from the plan and brief page; replace with Arnaud's own words if he gives them.)

## What we're building

TBC. The team is leaning towards amplification: a central brain that tags and structures content, with agents on top to publish and amplify it.

## Decided

Don't record architecture, design or tech choices here until the team has made them.

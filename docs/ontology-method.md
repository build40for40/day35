# Building an ontology for any content: the method

> **First draft.** Written on Day 35 from two worked examples: OVNI (a French and English deep tech VC podcast network) and 40 for 40 itself. Both lists are starting points that real tagging has to prove or change.

Every tenant who signs up brings different content and different questions, so the store cannot have one fixed set of tags. What stays the same is the **method** for getting from "here is our content" to "here is a list the store and its agents can trust". This file is that method. [`ontology.md`](ontology.md) is the contract the method produces records for, and [`seeds/`](../seeds) holds each tenant's result.

If you are an agent onboarding a tenant, read [The steps](#the-steps) and run them in order. Stop at every step marked **a person decides**.

## What an ontology is for

An ontology is not a taxonomy for its own sake. Every field and every tag has to earn its place by a question someone will ask or an action it unlocks. In this system there are four jobs:

| Job | Example question | What it needs |
| --- | --- | --- |
| **Find** | "Which of our episodes talk about exits?" | Topics on assets and on moments |
| **Choose** | "What should we amplify this week?" | Topics, timeliness, analytics, what is already out |
| **Match** | "Who should we send this to?" | Topics on content and on audience, relationships |
| **Measure** | "Which topics do well, on which platform?" | Analytics, platform, kind, topics |

If a proposed tag helps none of the four, leave it out. Adding it later is cheap, removing it once agents have used it is not.

## The fixed spine and the tenant's layer

The contract fixes the shape. The tenant supplies the words.

| Fixed by the contract (the same for everyone) | Supplied by the tenant (a seed folder) |
| --- | --- |
| The record shapes: asset, moment, audience member | **Topics** (with a parent and a "belongs / not belongs" line each) |
| Kinds, platforms and audience segments, because rules key off them | **Shows**, the series or channels content belongs to |
| Confidence, review and hierarchy rules | **Relationships** to the tenant (customer, guest, sponsor) |
| The checker and the splitting tests | **Sub-kinds, sub-platforms, sub-segments**, to narrow the fixed lists |

Two of the fixed lists are shaped by the first tenant and are the honest limits of the spine today: the audience segments (LP, founder, talent and so on) and the requirement that every topic has a French label. See [Known limits](#known-limits).

## The steps

### 0. Onboard: get the inputs

Nothing starts without these. See [What we need from a tenant](#what-we-need-from-a-tenant) for the full list.

**Pre-fill before you ask.** Most answers are already public. Fill the [intake template](onboarding-intake.md) from the tenant's website, newsletter, channels and feeds first, mark every answer `public`, `inferred` or `ask`, and then ask the tenant only to correct it and to supply the `ask` rows. [`seeds/40for40/onboarding.md`](../seeds/40for40/onboarding.md) was made this way from the 40 for 40 site and Substack, and its day titles already suggested changes to the starter topic list. Public pages only, nothing behind a login, and never a guess marked as a fact.

**A person decides** that the inputs are enough.

### 1. Name the jobs

Write five to ten real questions the tenant wants the store to answer, in their words. Group them under find, choose, match and measure. These become the test of the finished list: if a question cannot be answered by the fields and tags, the ontology is missing something. Do this before looking at the content, so the content doesn't talk you into a taxonomy that answers nothing.

### 2. Decide the unit and the grain

Decide what one **asset** is and how finely to cut it. The contract's rule is that an asset is one published item on one platform, and a timed asset is cut into **moments**, topic-tagged stretches of a few minutes.

| Content | Asset | Moments |
| --- | --- | --- |
| Podcast or video episode | One episode on one platform | Yes, from a timestamped transcript |
| Live stream | One stream | Yes, but expect long stretches that are setup chatter, and tag them honestly |
| Newsletter or article | One post | No timestamps, so tag the whole asset and let the chunker split the text |
| Social post, carousel, short | One post | No. Link it to its source with `parent_id` |
| PDF or document | One file | No |
| Notes, a PRD, a build log | One file or entry | No |

If a source has no timestamps, moments stay empty and search works on the text only. That is fine, it is not a failure.

### 3. Separate the facets

Keep one question per facet, and never let two blur into one list.

- **What kind of thing is it?** `kind`, `show`, `sub_kind`. Mostly a fact, not a judgement.
- **What is it about?** `topics`. The only judged facet, and the one this method spends most of its time on.
- **Who is in it?** `guest`, `people_mentioned`, `companies_mentioned`. Taken from the text, never inferred.
- **Who is it for?** Audience segments and relationships.
- **How did it do?** Analytics, filled in by the store, never estimated.

The usual mistake is a topic list that also tries to say what kind of thing something is ("Interview", "Announcement") or who it is for. Put those in their own facet.

### 4. Draft the topic list from the content, not from your head

This is the step that goes wrong when it is done at a desk.

1. **Take a sample** of 10 or more assets across the tenant's formats and eras, not just the latest.
2. **Read them** (or have an agent read them) and write what each stretch is about in plain words.
3. **Cluster** the plain words. Name each cluster in the tenant's vocabulary.
4. **Aim for 15 to 30 top-level topics.** Fewer than 12 are too coarse to find anything, more than 35 are too fine for an agent to apply consistently.
5. **Write the two lines that matter.** For every topic, `belongs` says what is in and `not_belongs` says what is out and which topic it goes to instead. The agent reads these to decide, so they matter more than the name. A topic that could fit almost any conversation gets a firm `not_belongs`.
6. **Keep topics about the content, not the format.** A topic should still make sense on a podcast, a post and a PDF.
7. **Start flat.** No sub-topics yet. The data will say which topics need them.

**A person decides** the draft list. It is theirs, so the words must be theirs.

### 5. Tag a sample and look at what happens

Generate the tagging brief for the tenant and run an agent on each sample asset, then check the result.

```bash
# Build the brief an agent reads (prints markdown)
pnpm --filter @day35/ontology brief --tenant "<name>" --about "<who they are, what the content is>" \
  --topics seeds/<tenant>/topics.json --version 1

# Check the tagged records against the tenant's lists, and report which topics are too broad or too narrow
pnpm --filter @day35/ontology validate records.jsonl \
  --topics seeds/<tenant>/topics.json --shows seeds/<tenant>/shows.json --relationships seeds/<tenant>/relationships.json \
  --topic-version 1 --broadness
```

Run it on 10 or more assets. Then ask the person who knows the content to **hand check** two or three of them. The agent's confidence numbers are not trustworthy until they are checked against a person's: on OVNI the agents hesitated on almost every tag, so the hesitation test flagged nearly everything. A hand-tagged sample is what calibrates it.

### 6. Calibrate with evidence, not opinion

The checker and the agents give you four kinds of signal. Each has a rule, and the numbers live in one place, `BROADNESS` in [`packages/ontology/src/enums.ts`](../packages/ontology/src/enums.ts).

| Signal | What it means | What to do |
| --- | --- | --- |
| **Too broad** | A topic is on more than 15% of moments or half the assets, and is also flagged by hesitation, a mixed definition or people overriding it (two tests of four) | Propose a split into sub-topics. A sub-topic needs at least 5 items in at least 2 assets |
| **Too narrow** | A topic was used fewer than 3 times | A candidate to merge back, but wait: a small sample under-uses specialist topics |
| **A gap** | Stretches that fit nothing, or agents suggesting the same new topic | Add a topic only when **two or more separate assets** show it. One asset is an anecdote |
| **Mixed** | The definition covers several things | Tighten `belongs` and `not_belongs` first. Often that fixes it without a split |

A split writes a `topic_proposal` record. **A person approves every split, merge and new topic.** Approval raises the tenant's topic list version, and the checker then lists the assets still tagged against the older list so they can be re-tagged.

### 7. Govern it

- **Who signs off.** Name one person who owns the topic list. Without one, the list drifts.
- **When it changes.** A change is a proposed diff, a decision, then a version bump. Never silently.
- **How often to look.** After the first real load, then every quarter, or sooner when the checker flags something.
- **Where the record lives.** The seed folder in git, so every change has a history and a reason.

## What we need from a tenant

To onboard a new tenant we need the following. Items marked **start** block the first run, the rest can follow.

| # | What | Why | |
| --- | --- | --- | --- |
| 1 | **Who they are and what the content is for**, in two or three sentences | It opens the tagging brief and sets the purpose | start |
| 2 | **The questions they want answered**, five to ten, in their words | They are the test of the finished list (step 1) | start |
| 3 | **Their content**: a list of published items with platform, link and date, from the CMS or by export | The raw material. Published items only | start |
| 4 | **Transcripts or text** for at least 10 items, across formats and years, and **how they are formatted** (timestamps, speaker labels, quality, language) | Tagging reads text. Timed transcripts give moments, untimed give whole-asset tags | start |
| 5 | **Their shows or series** and each one's language | The show list | start |
| 6 | **Their own vocabulary**: words they already use for topics, categories or tags, even messy ones | The first draft uses their words | start |
| 7 | **One person who signs off the topic list** and can hand check a sample | Every split and new topic needs a decision | start |
| 8 | **Who they relate to**: the kinds of people around the content (customers, guests, sponsors, members) | The relationship list | |
| 9 | **Their audiences**, if they want content matched to people: the groups, what is known about each, and where the data lives | The audience side. Needs a consent basis | |
| 10 | **Analytics sources** and how often they can be pulled | Measure | |
| 11 | **Anything off limits**: private material, embargoes, people who must not be named | Privacy and what is never extracted | |
| 12 | **Languages** the content is in | Tagging and labels | |

Never accept real personal data into the public repository. A tenant's content and audience stay in the store, and only the **shape** and the tenant's own lists live in git.

## Running it end to end

1. Create `seeds/<tenant>/` with `topics.json`, `shows.json` and `relationships.json`, plus optional sub-lists.
2. Check the lists load: `pnpm --filter @day35/ontology test` checks every seed folder.
3. Generate the brief, tag a sample, validate with `--broadness` (step 5).
4. Calibrate (step 6) and get each change approved.
5. Extract the rest of the content following the contract's [instructions for the extraction agent](ontology.md#instructions-for-the-extraction-agent), validate it, and load it.

## Worked example 1: OVNI

Two podcasts (a French one and an English one) from a deep tech VC fund.

- **Start:** 26 topics, drafted by the product lead with an agent from the shows' content and a hand-tagged sample. The fund has not yet signed the list off.
- **Tagged:** 30 episodes (10 of each show plus 10 older French ones) from YouTube captions and, for the older ones, Google Drive transcripts.
- **What the data said:** the "investing" topics (`vc_craft`, `funds_lps`, `leadership_life`, `europe_policy`) were on a quarter to a half of everything, so they were split into 11 sub-topics. Four gaps showed up in at least two episodes and became topics (`banking_valuation`, `emerging_markets`, `brand_content`, `hardware_product`), which took the list to 40.
- **After the split:** 40% of tags landed on a sub-topic, and none of the four parents was flagged any more. Only 4% of moments fit no topic.
- **What we learned:** the `belongs` and `not_belongs` lines matter more than names. The parents become labels that are never applied directly, which is fine because searching a parent includes its children. Agent confidence has to be calibrated by a person's tags. Garbled captions break names but not topics.

## Worked example 2: 40 for 40

A daily live build with guests, plus short videos, letters and notes. The content is unusual: a 5 hour stream is mostly setup chatter and debugging, and the "subject" of each day changes completely.

[`seeds/40for40/`](../seeds/40for40) is a **starter**, drafted from how the content is structured, not yet from tagged assets. Treat it as step 4 done on paper and steps 5 and 6 still to run. It splits the topics into the facets the content actually has:

Treat the grouping below as the version that was tagged. The findings above say to split it into process topics and a separate domain.

- **How it is built:** `vibe_coding_craft`, `ai_tools_models`, `product_definition`, `design_brand`, `form_factors`, `ai_agents`, `shipping_infra`.
- **How it went:** `build_failures`, `demo_results`.
- **The people:** `problem_story`, `guest_story`, `first_time_builders`.
- **What is built for** (the day's domain): `home_family_food`, `health_wellbeing`, `business_admin`, `creative_media`, `community_events`, `learning_education`.
- **The series itself:** `unlocks_sponsors`, `behind_the_series`, `stream_production`.

The domain topics are the weakest part. They are guesses at what 40 apps will cover, so expect the first tagging run to change them. The list also has no sub-topics yet, on purpose.

**First tagging round (10 days, 65 hours, 476 moments).** The starter did not survive contact with real content, which is what the round is for:

- **It mixed two facets.** The list held both *what happens in the stream* (defining the product, design, shipping, failures) and *what the day is for* (health, home, work, creators). Agents tagged the process every time, so `product_definition` was on 38% of moments and all 10 days, and the domain topics were almost never used (`health_wellbeing`, `business_admin` and `community_events` got zero). The fix is the method's own step 3: keep them as **two facets**, a per-asset `domain` (what the day's problem is for) next to the per-moment process topics. Today the contract has one topic list, so a second facet is a contract change (see [Known limits](#known-limits)).
- **A repeating format breaks the reach test.** Every day has the same skeleton (define, design, ship, fail), so every process topic is on most assets and 12 of 21 topics were flagged too broad. For a series like this, judge reach by share of moments only, and expect sub-topics (for example inside `product_definition`) rather than merges.
- **Silence is not a topic.** 21% of the time (lunch breaks, dead air, Whisper looping on "thank you") has no usable speech. Only 8% of moments are untagged, because the agents folded long gaps into a few segments, so count untagged time as well as untagged moments.
- **Gaps:** only a few recurred across days, and by our grouping: data sources and APIs (days 4, 9, 18), content and video production (2, 4), startup strategy and pitching (16, 29) and enterprise AI adoption (6, 28). The other 17 suggestions came from one day each and wait.
- **Tag confidence is low everywhere** (most tags are hesitant), so all 10 records need human review. Names are garbled in nearly every transcript.

The next step is not another tagging round. It is to split the seed into two facets, rewrite `product_definition` with sub-topics, and re-run.

## Known limits

These are the places where the spine is still shaped by the first tenant. None is a reason to wait, but each is a reason to expect a contract change when a real tenant hits it.

1. **There is one topic facet.** A tenant whose content has both a process and a subject (a daily build with a different problem each day) needs two, such as a per-asset `domain` beside the topics. A tenant-defined second facet is a likely contract 0.5, found by the 40 for 40 round.
2. **Audience segments are fixed** (`lp`, `founder`, `talent`, `partner`, `journalist_pr`, `phd`, `industry_head`, `enthusiast`), and each carries its own fields. A tenant with different audiences has to map them onto these and narrow with sub-segments. A tenant-defined segment list is another likely contract 0.5 change.
3. **`label_fr` is required** on every topic. A tenant with no French fills in a draft translation. It should become a per-tenant list of languages.
4. **Platforms are a fixed list.** Anything else is `other`, narrowed with a sub-platform (Twitch and GitHub are sub-platforms of `other` for 40 for 40).
5. **Moments need `[hh:mm:ss]` lines.** Transcripts that stamp blocks, like `(3:51 - 11:57)`, need converting first, and a block with no inner timestamps gives only estimated moment times.
6. **Agent confidence is uncalibrated** until a person has tagged a sample to compare against.
7. **Topic suggestions need a second source.** One asset suggesting a topic is not a reason to add it.

## Open questions

1. Who is the topic list owner for a self-service tenant: the tenant, or us on their behalf?
2. How does a tenant hand over its content: a CMS sync, an export, or the bridge?
3. When does a tenant's list stop being a draft? One idea is after two quarters with no split and fewer than 5% of moments untagged.
4. Should two tenants be able to share a topic list when they publish about the same field?

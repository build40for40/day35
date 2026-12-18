# Content store: what we store with each asset

> **First draft.** Written on Day 35 before we've seen the real CMS schema or any real assets. Everything here can change.

Every asset in the store is already published. Each row is one published item on one platform.

## Basics

- Title
- Kind (episode, short, highlight video, carousel, PDF, email digest, post)
- Show (Fault Lines, OVNIs)
- Episode number
- Language (EN or FR)
- Platform (YouTube, Spotify, LinkedIn, newsletter and so on)
- URL
- Published date
- Source episode it came from, if it is a derivative
- Transcript or text, where there is one

## People and companies

- Guest
- Other people mentioned
- Companies mentioned

## Tags

- Topics (1 to 3, from a fixed list)
- Keywords
- Evergreen or timely
- Which derivatives would suit it but don't exist yet (short, carousel, email, summary)
- Audience segments it suits (Partner, LP, Founder, see below)
- Who or what tagged it, and how confident (a human checks the low-confidence ones)

## Audience

The content is meant to reach ten kinds of audience. Each person has a **segment** and a **status** (current or potential), so "current LPs" and "potential LPs" are the same segment with a different status.

| Segment | Statuses |
| --- | --- |
| **LP** | current, potential |
| **Founder** | current, potential |
| **Talent** (talent pool) | current, potential |
| **Partner** | OVNI partner or other partner (see below) |
| **Journalist or PR** | |
| **PhD** | |
| **Industry head** | |
| **Tech and frontier enthusiast** (people from industry interested in tech and the new frontier) | |

Partners are either **OVNI partners** (the team, who also host the shows and can amplify) or **other partners** (external VCs and co-investors).

We store the same basics for each, plus a few fields per segment. Topics and language are shared with the assets, so "which assets suit this person" is a match on those.

The first fields below are based on 11 sample LinkedIn profiles (5 Partner, 2 LP, 4 Founder). We have no samples yet for the other segments. The profiles themselves, with names and contact details, are not stored in this public repo.

**For anyone in the audience**

- Segment and status (current or potential)
- Role and organisation
- City and country
- Languages (the samples mix French, English, German, Spanish and Italian, so language matching matters)
- Topics they care about (same list as the assets)
- Preferred channel (email, WhatsApp, PDF, LinkedIn)
- How they relate to OVNI (portfolio founder, LP since when, co-investor, team)
- Last contacted
- Can they amplify? Do they run a podcast, newsletter or YouTube channel, and how big is it
- Consent and opt-outs

**Partners**

- Partner type (OVNI partner or other partner)
- Stage focus (pre-seed, seed)
- Typical ticket size
- Geography focus (for example Europe, or Europe to US)
- Sectors they back (deep tech, AI, semiconductors, quantum, health, energy, cyber)
- Interested in co-investing
- Media and speaking activity

**LPs**

- Type (angel, operator turned investor, impact investor, exited founder)
- Sectors they invest in (SaaS, AI, deep tech, impact)
- Other funds they are an LP in
- Direct investments that overlap with OVNI companies
- Board roles and ecosystem roles

**Founders**

- Company and what it builds
- Sector (the samples are photonics, robotics and medical ultrasound)
- Stage and whether they are raising
- Technical background (PhD, researcher, engineer)
- Prior exits
- Is it an OVNI portfolio company
- Plans to expand to the US

**Journalists and PR**

- Outlet or agency
- Beat (the topics they cover)
- Reach of the outlet
- Past coverage of OVNI or its shows
- Embargo and press-release preferences

**Talent (current and potential)**

- Role or skill area
- Seniority
- Where they work now, or whether they work at OVNI or a portfolio company
- Open to roles (yes, no or unknown)
- Source (for example a guest, a founder's team or an event)

**PhDs**

- Field and research topic
- University or lab
- Year of study
- Interest in startups or in spinning out

**Industry heads**

- Company and sector
- Seniority
- Whether they could be a customer, partner or guest for a portfolio company

**Tech and frontier enthusiasts**

- Industry they work in
- Topics they follow
- Where they found us (which asset or platform)
- How engaged they are (subscriber, listener, event attendee)

## Analytics

Latest numbers, with the date they were refreshed. Any can be empty if the platform doesn't give it.

- Views, plays or reads
- Likes, comments, shares, saves
- Link clicks
- Watch or listen time and average completion
- New followers or subscribers
- Email open rate and click rate
- Rank within its show and kind (0 to 100)
- Top 10% flag, so we know what to resweat

The history of these numbers is kept separately, one reading per date.

## Open questions

1. Separate store with a CMS sync, or a bridge into the CMS?
2. One fixed topic list with French aliases, or two lists?
3. Is there a CRM to hold audience preferences, or do we start our own?
4. Which platforms can we pull analytics from first, and how often?
5. The plan mentions two more shows that aren't on the public page. Where are they?

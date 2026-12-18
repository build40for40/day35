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
- Audience it suits (show, LP segment)
- Who or what tagged it, and how confident (a human checks the low-confidence ones)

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
3. Is there a CRM to hold LP contact preferences, or do we start our own?
4. Which platforms can we pull analytics from first, and how often?
5. The plan mentions two more shows that aren't on the public page. Where are they?

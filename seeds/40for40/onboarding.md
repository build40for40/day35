# 40 for 40: onboarding intake, pre-filled from public sources

> **First draft, filled in on 18 December 2026** from the public website (build40for40.com) and the public Substack (build40for40.substack.com), the way the [intake template](../../docs/onboarding-intake.md) describes. Nothing here came from the team or from private files. The team's job is to **correct the `inferred` rows and fill the `ask` rows**.

Statuses: `public` (said on a public page, source given), `inferred` (our reading, to confirm), `ask` (the tenant must supply it).

## The twelve answers

### 1. Who they are and what the content is for: `public`

40 for 40 builds 40 apps in 40 days, live in public, from Monday 2 November 2026. Each day starts with a problem that a person has submitted and a sponsor has backed. The three hosts and a special guest turn it into an app by the end of the day. The newsletter calls itself "not really a newsletter" but a personal email from the three hosts to friends. The content exists to show the building, to bring in problems and sponsors, and to teach people as it goes.

Sources: the site's header and sponsor flow, and the launch letter ("40 apps, 40 days, live - starting tomorrow").

The rules, in the team's words: no customer, no code (a day does not start until someone has paid for it), and live by end of day (the challenge is set by the sponsor, the form factor is drawn at random).

### 2. The questions they want answered: `inferred`

Nothing public states these. They are our reading of what the site and letters are for. **Confirm or replace.**

| Job | Example question |
| --- | --- |
| Find | Which days built something for health, kids or work? Where did we explain how an agent remembers things? |
| Choose | Which day's story is worth a fresh post or short this week? Which shipped days have no write-up yet? |
| Match | Which sponsors, guests and problem owners should hear about this clip? Who has not been thanked? |
| Measure | Which kinds of day pull the most views or sign-ups, and on which platform? |

### 3. Their published content: `public`

| Where | What | Count seen |
| --- | --- | --- |
| Website | One page per day (title, problem, status: shipped, shipwrecked, upcoming, guest day, hackathon) | 35 days listed. 26 of 40 shipped and 7 shipwrecked at the time of reading, Day 35 up next |
| Substack | A letter per day plus other posts | 33 posts from 1 November to 17 December 2026 |
| Twitch | A full replay per day, linked from each day page ("Watch the full build", 5 to 7 hours) | One per day |
| Short video | Referred to in the launch letter ("learning in public, one short at a time") | Not counted. Platform to confirm |

### 4. Transcripts or text: `inferred`

- The **Substack letters** are public text, 33 of them, untimed. Good for whole-asset tags.
- The **Twitch replays** have no public captions. The team holds Whisper transcripts of the replays, timed but with no speaker labels, and about half of each stream is setup chatter, silence or Whisper hallucination. **Ask:** confirm they can be used and where they live.
- Format: English throughout. Streams are timed, letters are not.

### 5. Their shows or series: `inferred`

| Series | Language | Cadence |
| --- | --- | --- |
| The daily live build (Twitch) | en | Weekdays, from 10:00 UK |
| The daily letter ("Day N: ...") | en | The day it ships |
| One-off posts by individual hosts | en | Irregular |
| Daily shorts | en | To confirm |

### 6. Their own vocabulary: `public`

Words the site and letters use: **problem**, **sponsor** (not "payer"), **back it**, **shipped**, **shipwrecked**, **upcoming**, **guest day**, **hackathon**, **form factor** (drawn at random), **the ball pit** (the pool of submitted ideas), **production credits**, **customer**, **unfunded problems**, **up next**. The topic list should say "shipwrecked", not "failed", and "sponsor", not "unlocker".

### 7. Who signs off the topic list: `ask`

The three hosts are public (Ben, Lawrence and Samira). Which one owns the list is not. On Day 35 Samira owns the ontology, so **confirm** her as the owner.

### 8. Who they relate to: `public`

From the sponsor and help forms: **problem submitters**, **sponsors**, **special guests**, **helpers** (offering office space or credits), **newsletter subscribers**, and **viewers**. The three hosts are the team. The seed's list uses `problem_owner`, `sponsor`, `guest`, `host`, `viewer` and `press`. `unlocker` is the team's own word and is not on the public pages, so **confirm** whether to keep it.

### 9. Their audiences: `inferred`

The letters say subscribers are mostly people who know a host personally ("you probably know Samira, Lawrence or Ben"), which points at friends, the wider founder and builder network, and would-be sponsors. No audience data is public. **Ask** whether they want content matched to people, and where that list lives.

### 10. Analytics: `ask`

Not public. Twitch, Substack and the site's own analytics are the likely sources. **Ask** which they can export and how often.

### 11. Anything off limits: `public` and `ask`

- **Public:** the site says a problem is shown with the submitter's first name only, a sponsor can choose to stay anonymous, and the privacy notice mentions GDPR. So extraction should record first names only for submitters and respect anonymity.
- **Ask:** anything not on a public page that must never be named or quoted, such as client work from a build day.

### 12. Languages and time zone: `public`

English. Times are UK time (Europe/London), with the viewer's local time beside them.

## What the public content says about the topic list

The 35 day titles on the site are the best public evidence for what the days are about. Grouped by our reading:

| What the day is for | Days (by title) | Count |
| --- | --- | --- |
| Lifestyle, fashion, beauty, self | Unknown birth time, Deciding what to wear, Chipped nails, Beauty routines without the comparison spiral | 4 |
| Kids, family and food | Screen-free kids' activities, Finding kids' Christmas gifts, Recipes stuck on Instagram, Ultra processed food guilt | 4 |
| Health and wellbeing | Daily life after stroke, Juggling training and nutrition, Forgetting urgent tasks with ADHD | 3 |
| Learning | Learning games from scratch, Rusty mental maths, Help teams learn AI | 3 |
| Work, careers and business | Cold outreach to founders, Sudden mass layoffs, Unbilled seamstress hours, Agency briefs full of holes, Meetings Suck, Anonymizing PhD applications, Measuring ad success | 7 |
| Creators and media | Repurposing writing into content, Ranking creator influence globally, Creators who never get round to filming | 3 |
| Community and relationships | Buried neighbourhood favour requests, Gratitude stays unsaid, Find the contacts worth a personal message, The best bits of your group chat | 4 |
| AI itself | Imagining a hopeful AI future, Scattered AI chats everywhere | 2 |
| Games and play | Who buzzed first? | 1 |
| Ethical shopping | Hard to know which brands are ethical | 1 |

Against the starter seed, this suggested the following. Each was applied in the rework:

- `lifestyle_beauty_fashion` is a real cluster (4 days) with no topic in the seed.
- `ai_and_society` (the hopeful future, scattered chats, teaching teams AI) has no home either.
- Work and careers is the biggest cluster (7), and `business_admin` covers only part of it. It may need a `careers_work_life` neighbour or a split.
- `games_and_play` is thin so far (1 day), so wait for a second.
- The seed's `problem_story` and `guest_story` are not about what a day is for, they are about who is on the stream. That is correct, but the "what a day is for" topics are where most of the choice is.

The titles are the day's problem and not what was discussed. **The first tagging round (10 days) overturned part of this:** the "what a day is for" topics were barely used, because agents tag what happens on the stream, not what the problem is about. The groups above became the nine `for_` topics that go on a whole day and nowhere else, and a re-test on three days confirmed they now say what each day is for. See [the method's worked example](../../docs/ontology-method.md#worked-example-2-40-for-40).

## What still has to come from the team

The `ask` rows above, as a short list:

1. Who owns the topic list (7).
2. Whether the Whisper transcripts can be used, and where they live (4).
3. Whether to keep `unlocker`, and whether a short-video platform is in scope (5, 8).
4. The questions in section 2, confirmed or replaced.
5. Which analytics can be exported (10).
6. Anything that must never be named (11).
7. Whether they want content matched to audience members, and where that data lives (9).

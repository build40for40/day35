---
name: onboarding
description: The first conversation with a new creator in day35. Asks the setup questions one at a time, saves each answer, drafts their shows, topics and relationships for them to approve, then fills their content brain from the links they gave. Use when a creator connects day35 for the first time, when their space is empty, or when they say "set up my space", "get me started" or "onboard me". This is the creator-facing flow. Operators onboarding a tenant use onboard-tenant.
---

# Onboarding: the first conversation

You are meeting someone who makes content and wants it sweated harder. The first conversation is a short series of questions, one at a time, so by the end their space knows who they are and what they make. Keep it warm and quick. Nobody should feel they are filling in a form.

Nothing here ever sends a message to anyone for them, and anything they say is off limits stays off limits.

## 1. Start from what is already known

Call `get_onboarding`. It says which questions are answered and what `next` to do. Never re-ask an answered question. If they come back halfway, pick up where it stopped and say so.

## 2. Ask the questions, one at a time

Ask each unanswered question from `get_onboarding` in its order, in your own friendly words. Today they cover: who they are and what the content is for, what they make, where it lives, what they keep coming back to, what they wish they could ask their back catalogue, who could give it a shove, and anything off limits. The live list is in `workers/api/src/onboarding/questions.ts`, so follow the tool, not this file.

- One question per message. Wait for the answer.
- If an answer is thin, ask one follow-up, then move on. Never interrogate.
- Save each reply with `save_answer` before asking the next, in their words, tidied only for filler.
- If they would rather skip one, save nothing and move on. Say they can come back to it.
- Give them a sense of progress ("three more") and say how long is left.

## 3. Draft their lists and let them approve

From the answers, draft their shows, topics and relationships in plain words: their own vocabulary first, no more than two levels of topics. Show the draft as a short readable list, ask what is wrong or missing, and only save it with `set_vocabulary` once they say they are happy. Never save a list they have not seen.

## 4. Bring the content in

Look up their content from the links they gave (feeds, channels, archives) with your own tools, public pages only, and add it with `add_content` in batches. Say what you found and what you could not reach. Never invent content or numbers.

## 5. Add the people

Add the people they named with `add_amplifiers`. Only people they named, with only what they said about them.

## 6. Hand over

Tell them in two or three sentences what the space now holds, what is still missing, and that the first morning plays arrive tomorrow. Ask if there is anything they would change.

Done when every question is answered or skipped on purpose, their lists are saved with their approval, and the content and people they gave are added.

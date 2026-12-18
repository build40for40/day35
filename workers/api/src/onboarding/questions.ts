import { now, type TenantDb } from "../db/index.ts";

export interface Question {
  id: string;
  question: string;
  hint: string;
  /** What an agent turns the answer into. */
  use: string;
}

/** The setup questions, a short version of the twelve answers in docs/onboarding-intake.md. */
export const QUESTIONS = [
  {
    id: "about",
    question: "Who are you, and what's your content for?",
    hint: "A couple of sentences, the way you'd say it at a party. Who makes it, who it's for and what you want it to do.",
    use: "The description every tagging brief and morning play starts from.",
  },
  {
    id: "shows",
    question: "What do you make?",
    hint: "Your podcasts, newsletters, channels and series. Say what language each one is in and how often it comes out.",
    use: "The shows list, through day35.setVocabulary.",
  },
  {
    id: "content",
    question: "Where does it all live?",
    hint: "Links to your YouTube channel, podcast feed, newsletter archive or a spreadsheet. Say where the transcripts are if you have them.",
    use: "Where to find their content to add with day35.addContent. Read public feeds and pages with your own tools.",
  },
  {
    id: "topics",
    question: "What do you keep coming back to?",
    hint: "The themes you talk about, in your own words. Bonus points for what doesn't count, like “fundraising, but not crypto”.",
    use: "The topics list, through day35.setVocabulary: their words become labels, and what counts and doesn't becomes belongs and not_belongs.",
  },
  {
    id: "questions",
    question: "What do you wish you could ask your back catalogue?",
    hint: "Like “which episode should I repost now this is in the news?” or “who should hear about this clip?”",
    use: "What the topic list has to make findable, and what the morning plays should chase.",
  },
  {
    id: "people",
    question: "Who could give your stuff a shove?",
    hint: "Name some people, how you know them (guest, client, investor, mate) and where they post. If anyone has asked not to be contacted, say so.",
    use: "The relationships list, through day35.setVocabulary, and the amplifiers to add with day35.addAmplifiers. Anyone who asked not to be contacted is opted_out.",
  },
  {
    id: "off_limits",
    question: "Anything off limits?",
    hint: "Private stuff, embargoes, people who must never be named. “Nope” is a perfectly good answer.",
    use: "Never import, tag or suggest anything this rules out.",
  },
] as const satisfies readonly Question[];

export type QuestionId = (typeof QUESTIONS)[number]["id"];
export const QUESTION_IDS = QUESTIONS.map((q) => q.id) as [QuestionId, ...QuestionId[]];
export const MAX_ANSWER = 5000;

export const isQuestionId = (id: string): id is QuestionId => (QUESTION_IDS as string[]).includes(id);

export async function readAnswers(db: TenantDb): Promise<Partial<Record<QuestionId, string>>> {
  const rows = await db.all<{ question_id: QuestionId; answer: string }>("SELECT question_id, answer FROM onboarding_answers WHERE tenant_id = ?1");
  return Object.fromEntries(rows.filter((r) => isQuestionId(r.question_id)).map((r) => [r.question_id, r.answer]));
}

/** Saves an answer, or forgets it when it's blank. */
export async function saveAnswer(db: TenantDb, id: QuestionId, answer: string): Promise<void> {
  const text = answer.trim();
  if (text === "") await db.run("DELETE FROM onboarding_answers WHERE tenant_id = ?1 AND question_id = ?2", id);
  else {
    await db.run(
      `INSERT INTO onboarding_answers (tenant_id, question_id, answer, updated_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (tenant_id, question_id) DO UPDATE SET answer = excluded.answer, updated_at = excluded.updated_at`,
      id,
      text,
      now(),
    );
  }
}

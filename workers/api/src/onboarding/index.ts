import { RelationshipListSchema, ShowListSchema, TopicListSchema } from "@day35/ontology";
import { z } from "zod";
import { setupStatus, type SetupStatus } from "../auth/setup.ts";
import { forTenant, type TenantDb } from "../db/index.ts";
import { importJsonl, type ImportReport } from "../import/records.ts";
import { readVocabulary, replaceRelationships, replaceShows, replaceTopics, type Vocabulary } from "../import/vocabulary.ts";
import { draftAsset, draftMember, draftVocabulary, type AmplifierItem, type ContentItem, type VocabularyInput } from "./drafts.ts";
import { isQuestionId, MAX_ANSWER, QUESTIONS, readAnswers, saveAnswer, type QuestionId } from "./questions.ts";

export { amplifierItem, contentItem, vocabularyInput } from "./drafts.ts";
export { MAX_ANSWER, QUESTION_IDS, QUESTIONS, saveAnswer, type QuestionId } from "./questions.ts";

export const MAX_ITEMS = 100;

export interface Onboarding {
  questions: { id: QuestionId; question: string; hint: string; use: string; answer: string | null }[];
  setup: SetupStatus;
  vocabulary: Pick<Vocabulary, "shows" | "topics" | "relationships">;
  next: string[];
}

/** What's left, in the order an agent should do it. */
function nextSteps(questions: Onboarding["questions"], setup: SetupStatus): string[] {
  const steps: string[] = [];
  const unanswered = questions.filter((q) => q.answer === null);
  if (unanswered.length > 0) {
    steps.push(`Ask the creator, one at a time, and save each reply with day35.saveAnswer: ${unanswered.map((q) => `${q.id} ("${q.question}")`).join(", ")}.`);
  }
  if (setup.shows === 0 || setup.topics === 0 || setup.relationships <= 1) {
    steps.push("Draft their shows, topics and relationships from the answers, show the creator the draft in plain words, then save it with day35.setVocabulary.");
  }
  if (setup.assets === 0) steps.push("Find their published content from the `content` answer and add it with day35.addContent.");
  if (setup.audience_members === 0) steps.push("Add the people from the `people` answer with day35.addAmplifiers.");
  if (steps.length === 0) steps.push("Setup's done. Tell the creator to make a daily 6:00 scheduled task saying \"Run my Noon Post\" with this connector on, or say it now to see today's plays.");
  return steps;
}

export async function readOnboarding(db: TenantDb): Promise<Onboarding> {
  const [answers, setup, vocabulary] = await Promise.all([readAnswers(db), setupStatus(db), readVocabulary(db)]);
  const questions = QUESTIONS.map((q) => ({ ...q, answer: answers[q.id] ?? null }));
  const { shows, topics, relationships } = vocabulary;
  return { questions, setup, vocabulary: { shows, topics, relationships }, next: nextSteps(questions, setup) };
}

/** Replaces each list the input names and leaves the others alone. Throws a ZodError when a list breaks the contract. */
export async function setVocabulary(db: TenantDb, input: VocabularyInput): Promise<Onboarding["vocabulary"]> {
  const draft = draftVocabulary(input);
  const shows = draft.shows && ShowListSchema.parse(draft.shows);
  const topics = draft.topics && TopicListSchema.parse(draft.topics);
  const relationships = draft.relationships && RelationshipListSchema.parse(draft.relationships);
  if (shows) await replaceShows(db, shows);
  if (topics) await replaceTopics(db, topics);
  if (relationships) await replaceRelationships(db, relationships);
  const { shows: s, topics: t, relationships: r } = await readVocabulary(db);
  return { shows: s, topics: t, relationships: r };
}

export interface AddReport {
  added: number;
  unchanged: number;
  rejected: { id: string; issues: string[] }[];
  needs_review: string[];
}

function summarise(report: ImportReport, ids: string[]): AddReport {
  return {
    added: report.accepted.asset + report.accepted.audience_member,
    unchanged: report.unchanged.asset + report.unchanged.audience_member,
    rejected: report.errors.map((e) => ({ id: ids[e.line - 1] ?? `item ${e.line}`, issues: e.issues.map((i) => `${i.path}: ${i.message}`) })),
    needs_review: report.needsReview,
  };
}

async function addRecords(db: TenantDb, queue: Queue, records: Record<string, unknown>[]): Promise<AddReport> {
  const report = await importJsonl(db, queue, records.map((r) => JSON.stringify(r)).join("\n"));
  return summarise(report, records.map((r) => String(r.id)));
}

export async function addContent(db: TenantDb, queue: Queue, items: ContentItem[]): Promise<AddReport> {
  const vocabulary = await readVocabulary(db);
  return addRecords(db, queue, items.map((item) => draftAsset(item, vocabulary)));
}

export function addAmplifiers(db: TenantDb, queue: Queue, items: AmplifierItem[]): Promise<AddReport> {
  return addRecords(db, queue, items.map(draftMember));
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const answerBody = z.object({ answer: z.string().max(MAX_ANSWER) });

/** `GET /onboarding` and `PUT /onboarding/answers/<question>`, for a tenant the caller has resolved. Null for any other route. */
export async function handleOnboarding(request: Request, route: string, env: Pick<Env, "DB">, tenantId: string): Promise<Response | null> {
  const db = forTenant(env.DB, tenantId);
  if (route === "/onboarding" && request.method === "GET") return json(await readOnboarding(db));

  const match = route.match(/^\/onboarding\/answers\/([a-z_]+)$/);
  if (match && request.method === "PUT") {
    const id = match[1]!;
    if (!isQuestionId(id)) return json({ error: `No question ${id}` }, 404);
    const parsed = answerBody.safeParse(await request.json().catch(() => undefined));
    if (!parsed.success) return json({ error: `Send { "answer": "..." }, ${MAX_ANSWER} characters at most` }, 400);
    await saveAnswer(db, id, parsed.data.answer);
    return json({ id, answer: parsed.data.answer.trim() || null });
  }
  return null;
}

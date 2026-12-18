import type { NoulQuestion } from "@typesafe-ai/sdk";
import { chunkTopicQuestion, MAX_CHUNK_TOPICS, YES, type TopicForQuestion } from "./questions.ts";
import type { Judge } from "./typesafe.ts";

export interface TopicScore {
  topic_id: string;
  score: number;
}

export interface ChunkTopics {
  scores: TopicScore[];
  kept: TopicScore[];
}

export async function tagChunkTopics(
  judge: Judge,
  passage: string,
  topics: readonly TopicForQuestion[],
): Promise<ChunkTopics> {
  if (topics.length === 0) return { scores: [], kept: [] };
  const questions: Record<string, NoulQuestion> = {};
  for (const topic of topics) questions[topic.id] = chunkTopicQuestion(topic);
  const { answers } = await judge.systemOne({ state: { passage }, questions });
  const scores = topics.map((topic) => ({ topic_id: topic.id, score: answers[topic.id]!.noul }));
  return { scores, kept: pickTopics(scores) };
}

export function pickTopics(scores: readonly TopicScore[]): TopicScore[] {
  return scores
    .filter((entry) => entry.score >= YES)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_CHUNK_TOPICS);
}

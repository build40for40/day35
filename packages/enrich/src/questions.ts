import { noul, type NoulQuestion } from "@typesafe-ai/sdk";
import type { Topic } from "@day35/ontology";

export const YES = 0.7;
export const NO = 0.3;
export const MAX_CHUNK_TOPICS = 2;

export type TopicForQuestion = Pick<Topic, "id" | "label_en" | "belongs" | "not_belongs">;

export function chunkTopicQuestion(topic: TopicForQuestion): NoulQuestion {
  return noul(`Is \`passage\` mainly about ${topic.label_en}?`, {
    true: `The main thread of the passage is this topic: ${topic.belongs}`,
    false:
      topic.not_belongs === null
        ? "The topic comes up only in passing, or the passage is mainly about something else."
        : `The topic comes up only in passing, or the passage is mainly about something else. This does not count as the topic: ${topic.not_belongs}`,
  });
}

export const matchQuestions = {
  same_content: noul(
    "Are `first` and `second` the same episode or piece of content, published in two places?",
    {
      true: "Both are copies of one recording or one piece of writing, such as an episode on YouTube and the same episode on Spotify.",
      false: "They are different episodes or pieces, even if they share a show, a guest or a subject.",
    },
  ),
  same_guest: noul("Do `first` and `second` feature the same guest?", {
    true: "The same person is the guest in both.",
    false: "Each features a different guest, or one has a guest and the other has none.",
  }),
  clip_of: noul("Is one of `first` and `second` a short cut taken from the other?", {
    true: "One is a short clip, highlight or excerpt cut from the longer recording or text of the other.",
    false: "Neither is cut from the other: they are full copies of one piece, or separate pieces.",
  }),
} as const;

import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { TenantDb } from "../db/index.ts";
import {
  addAmplifiers,
  addContent,
  amplifierItem,
  contentItem,
  MAX_ANSWER,
  MAX_ITEMS,
  QUESTION_IDS,
  QUESTIONS,
  readOnboarding,
  saveAnswer,
  setVocabulary,
  vocabularyInput,
} from "../onboarding/index.ts";
import { SIGNED_IN } from "./security.ts";

const ONBOARD_PROMPT = [
  "Set up my day35 space with me, the content brain that suggests what to post every morning.",
  "Call get_onboarding first and follow its `next` steps in order.",
  "Ask me the unanswered questions one at a time, in a friendly way, and save each reply with save_answer before asking the next.",
  "Then draft my shows, topics and relationships from my answers. Show me the draft in plain words and save it with set_vocabulary once I'm happy.",
  "Then look up my content from the links I gave (feeds, channels, archives) with your own tools and add it with add_content, in batches.",
  "Then add the people I named with add_amplifiers.",
  "Respect anything I said is off limits. Nothing here ever sends a message to anyone.",
].join(" ");

/** The tools an agent uses to set a creator up by talking to them, instead of them filling in the setup page. */
export function registerOnboarding(server: McpServer, db: TenantDb, queue: Queue, run: (work: () => Promise<unknown>) => Promise<CallToolResult>): void {
  server.registerTool(
    "get_onboarding",
    {
      _meta: SIGNED_IN,
      title: "Get onboarding",
      description:
        "Where the creator's setup stands: the setup questions with their answers so far (null when unanswered), what each answer is used for, " +
        "counts of what's in the store, their current shows, topics and relationships, and `next`, the steps left in order. Start every setup here.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    () => run(() => readOnboarding(db)),
  );

  server.registerTool(
    "save_answer",
    {
      _meta: SIGNED_IN,
      title: "Save answer",
      description:
        "Save the creator's reply to one setup question, in their own words (tidy filler, don't rewrite). Saving a blank answer clears it. " +
        `Questions: ${QUESTIONS.map((q) => `${q.id} ("${q.question}")`).join(", ")}.`,
      inputSchema: z.object({ question_id: z.enum(QUESTION_IDS), answer: z.string().max(MAX_ANSWER) }),
    },
    ({ question_id, answer }) =>
      run(async () => {
        await saveAnswer(db, question_id, answer);
        return { question_id, saved: answer.trim() !== "" };
      }),
  );

  server.registerTool(
    "set_vocabulary",
    {
      _meta: SIGNED_IN,
      title: "Set vocabulary",
      description:
        "Save the creator's shows, topics and relationships, the lists everything else is tagged against. Each list you send replaces that whole list, " +
        "so send every item to keep, and leave a list out to keep it as it is. Check the draft with the creator first. Returns the saved lists.",
      inputSchema: vocabularyInput,
    },
    (input) => run(() => setVocabulary(db, input)),
  );

  server.registerTool(
    "add_content",
    {
      _meta: SIGNED_IN,
      title: "Add content",
      description:
        `Add up to ${MAX_ITEMS} published items (episodes, videos, posts, newsletters), one per platform: the YouTube and Spotify copies of an episode are two items. ` +
        "Give what you know and the rest is worked out. Adding an item again with the same id updates it. Set up shows and topics first, since items are checked against them. " +
        "Returns how many went in and why any bounced.",
      inputSchema: z.object({ items: z.array(contentItem).min(1).max(MAX_ITEMS) }),
    },
    ({ items }) => run(() => addContent(db, queue, items)),
  );

  server.registerTool(
    "add_amplifiers",
    {
      _meta: SIGNED_IN,
      title: "Add amplifiers",
      description:
        `Add up to ${MAX_ITEMS} people who could amplify the creator's content: who they are, how the creator knows them and the channels they own. ` +
        "Adding someone again with the same id updates them. Set up relationships first, since people are checked against them. " +
        "Never add someone the creator ruled out, and mark anyone who asked not to be contacted as opted_out. Returns how many went in and why any bounced.",
      inputSchema: z.object({ items: z.array(amplifierItem).min(1).max(MAX_ITEMS) }),
    },
    ({ items }) => run(() => addAmplifiers(db, queue, items)),
  );

  server.registerPrompt(
    "onboard",
    { title: "Set up my space", description: "Walks the creator through setup by asking them questions, then fills in their space." },
    () => ({ messages: [{ role: "user", content: { type: "text", text: ONBOARD_PROMPT } }] }),
  );
}

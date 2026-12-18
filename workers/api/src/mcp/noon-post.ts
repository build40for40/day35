import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { op, type Operation } from "./operations.ts";
import { NOON_POST } from "./playbook.ts";

// The Noon Post is the daily run's name, unique so "run my Noon Post" never reads as a general request.
// Claude on the web and in scheduled tasks has no local skills, so the server hands over the playbook itself.

export const NOON_POST_INSTRUCTION =
  'When the creator says "Noon Post" (or "run my Noon Post"), call get_noon_post first and follow the playbook it returns exactly, to the end. It starts with setup when their space is new.';

export const noonPostOperations = (): Record<string, Operation> => ({
  getNoonPost: op({
    tool: "get_noon_post",
    title: "Get the Noon Post playbook",
    description:
      'The playbook for the Noon Post, the creator\'s daily run: find what to sweat today, who to tell and where, draft every message and save up to 3 plays. ' +
      'Call this first whenever they say "Noon Post" or "run my Noon Post", then follow it step by step.',
    schema: z.object({}),
    run: async () => ({ playbook: NOON_POST }),
  }),
});

export function registerNoonPostPrompt(server: McpServer): void {
  server.registerPrompt(
    "noon_post",
    { title: "Run my Noon Post", description: "Today's plays: what to sweat, who to tell and every message drafted, saved to the Play page." },
    () => ({ messages: [{ role: "user", content: { type: "text", text: `Run my Noon Post. Follow this playbook exactly.\n\n${NOON_POST}` } }] }),
  );
}

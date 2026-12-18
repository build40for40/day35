import { createMcpHandler, McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { SearchError } from "../search/index.ts";
import { MemberError } from "../members/members.ts";
import { StoreError } from "../store/index.ts";
import { EXECUTE_ANNOTATIONS, executeDescription, executeInput, renderScriptRun, runScript } from "./execute.ts";
import { NOON_POST_INSTRUCTION, registerNoonPostPrompt } from "./noon-post.ts";
import { registerOnboardPrompt } from "./onboarding.ts";
import { operations, type McpContext } from "./operations.ts";
import { PlaysError } from "./plays.ts";
import { SIGNED_IN } from "./security.ts";

export type { McpContext } from "./operations.ts";

const text = (value: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const failure = (message: string): CallToolResult => ({ isError: true, content: [{ type: "text", text: message }] });

/** Turns the errors the store, search and plays throw on bad input into a tool error the agent can read and fix. */
async function run(work: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return text(await work());
  } catch (error) {
    if (error instanceof z.ZodError) return failure(`Invalid input: ${z.prettifyError(error)}`);
    if (error instanceof StoreError || error instanceof SearchError || error instanceof PlaysError || error instanceof MemberError) return failure(error.message);
    throw error;
  }
}

/**
 * One MCP server for one request, scoped to the tenant the API key or OAuth token resolved to. Each read is a tool of its own,
 * marked read-only so lookups never ask for approval. Every write goes through `execute`, which runs the agent's script against `day35.*`.
 */
export async function buildServer(ctx: McpContext): Promise<McpServer> {
  const { ops, topicList } = await operations(ctx);

  const server = new McpServer(
    { name: "day35-store", version: "0.1.0" },
    {
      instructions: [
        "The content brain of one creator: their published content (works, each on several platforms), the people who can amplify it, and the daily plays.",
        "Everything is scoped to the creator whose account or API key you connected with. Nothing here sends a message to anyone.",
        "Look things up with the read tools. Save through execute, whose script calls day35.* and can chain several steps in one call.",
        "If their space is new or they ask to set it up, call get_onboarding and follow its `next` steps.",
        NOON_POST_INSTRUCTION,
        `Their topics: ${topicList}.`,
      ].join(" "),
    },
  );

  for (const { tool, title, description, schema, run: work } of Object.values(ops)) {
    if (!tool) continue;
    server.registerTool(tool, { _meta: SIGNED_IN, title, description, inputSchema: schema, annotations: { readOnlyHint: true } }, (input) =>
      run(() => work(input as never)),
    );
  }

  server.registerTool(
    "execute",
    {
      _meta: SIGNED_IN,
      title: "Save to the brain",
      description: executeDescription(ops, topicList),
      inputSchema: executeInput,
      annotations: EXECUTE_ANNOTATIONS,
    },
    async ({ code }) => {
      const result = await runScript(code, ops, ctx.env.LOADER);
      return { ...(result.error ? { isError: true } : {}), content: [{ type: "text", text: renderScriptRun(result) }] };
    },
  );

  registerOnboardPrompt(server);
  registerNoonPostPrompt(server);

  return server;
}

/**
 * Serves `/mcp` over Streamable HTTP, statelessly: every request builds a fresh server for the caller's tenant,
 * so nothing lives between requests and no Durable Object is needed.
 */
export function handleMcp(ctx: McpContext): Promise<Response> {
  return createMcpHandler(() => buildServer(ctx)).fetch(ctx.request);
}

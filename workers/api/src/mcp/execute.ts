import { DynamicWorkerExecutor, generateTypesFromJsonSchema, type ExecuteResult } from "@cloudflare/codemode";
import { z } from "zod";
import { MemberError } from "../members/members.ts";
import { SearchError } from "../search/index.ts";
import { StoreError } from "../store/index.ts";
import type { Operation } from "./operations.ts";
import { PlaysError } from "./plays.ts";

const SCRIPT_TIMEOUT_MS = 30_000;

export const executeInput = z.object({
  code: z.string().trim().min(1).max(20_000).describe("An async arrow function in plain JavaScript that calls day35.* and returns only what you need for your reply."),
});

export const EXECUTE_ANNOTATIONS = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

/** The `day35.*` declarations, generated from each operation's schema and description. */
export function apiTypes(ops: Record<string, Operation>): string {
  return generateTypesFromJsonSchema(
    Object.fromEntries(
      Object.entries(ops).map(([name, { description, schema }]) => [name, { description, inputSchema: z.toJSONSchema(schema, { io: "input" }) as never }]),
    ),
  )
    .replace("declare const codemode:", "declare const day35:")
    .replace(/^\s*\* @param .*\n/gm, "")
    .replace(/^type \w+Output = unknown\n/gm, "")
    .replace(/Promise<\w+Output>/g, "Promise<any>");
}

export function executeDescription(ops: Record<string, Operation>, topicList: string): string {
  return `Runs a short JavaScript function against the day35.* API: every save and change to the creator's space goes through here. Chain several steps in one call, like finding a person, logging the contact and reading back the result.

Write one async arrow function in plain JavaScript, with no TypeScript. Each day35.* call takes one object and saves as it runs. A call that fails throws with a message saying why, and the calls before it stay saved. Return only what you need for your reply. console.log lines come back too. There's no network, only day35.*. Reads are their own tools too, so use those for a plain lookup.

Their topics: ${topicList}.

Example:
async () => {
  const { amplifiers } = await day35.findAmplifiers({ asset_id: "ep-12-youtube", limit: 3 });
  const sophie = amplifiers.find((a) => a.name?.startsWith("Sophie"));
  await day35.logContact({ audience_member_id: sophie.id, channel: "whatsapp", note: "Sent the Slush clip" });
  return sophie.id;
}

${apiTypes(ops)}`;
}

const KNOWN_ERRORS = [z.ZodError, StoreError, SearchError, PlaysError, MemberError];

/** The functions a script can call. Each checks its input against the operation's schema and throws a message the agent can act on. */
export function scriptApi(ops: Record<string, Operation>, onCall: (name: string) => void = () => {}): Record<string, (input?: unknown) => Promise<unknown>> {
  return Object.fromEntries(
    Object.entries(ops).map(([name, { schema, run }]) => [
      name,
      async (input: unknown = {}) => {
        const parsed = schema.safeParse(input);
        if (!parsed.success) throw new Error(`day35.${name}: ${z.prettifyError(parsed.error)}`);
        try {
          const result = await run(parsed.data as never);
          onCall(name);
          return result;
        } catch (error) {
          if (KNOWN_ERRORS.some((known) => error instanceof known)) throw new Error(`day35.${name}: ${(error as Error).message}`);
          throw error;
        }
      },
    ]),
  );
}

export interface ScriptRun extends ExecuteResult {
  /** The day35.* calls that finished, in order. */
  calls: string[];
}

/** Runs the agent's script in a fresh isolate with no network, no env and nothing but `day35.*`, which runs here on the host. */
export async function runScript(code: string, ops: Record<string, Operation>, loader: WorkerLoader): Promise<ScriptRun> {
  const calls: string[] = [];
  const executor = new DynamicWorkerExecutor({ loader, timeout: SCRIPT_TIMEOUT_MS });
  try {
    return { ...(await executor.execute(code, [{ name: "day35", fns: scriptApi(ops, (name) => calls.push(name)) }])), calls };
  } catch (error) {
    return { result: undefined, error: error instanceof Error ? error.message : String(error), calls };
  }
}

/** What execute sends back: the returned value as compact JSON, then any console lines. On an error, which calls had already finished. */
export function renderScriptRun({ result, error, logs, calls }: ScriptRun): string {
  const finished = calls.length ? `Finished before it: ${calls.map((name) => `day35.${name}`).join(", ")}.` : "Nothing ran before it.";
  const body = error ? `Error: ${error}\n${finished}` : result === undefined ? "Done." : typeof result === "string" ? result : JSON.stringify(result);
  return logs?.length ? `${body}\n\nLogs:\n${logs.join("\n")}` : body;
}

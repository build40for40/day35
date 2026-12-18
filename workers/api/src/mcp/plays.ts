import { handlePlays, type PlaysEnv } from "../plays/routes.ts";

export class PlaysError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Calls the plays routes in process with a request of our own. The plays code still picks its tenant itself,
 * so this forwards the caller's own `Authorization` header (an API key) for when it reads the tenant from it,
 * and falls back to `PLAYS_TOKEN` for saving while that's what `POST /plays` checks.
 */
export async function callPlays(
  env: PlaysEnv,
  caller: Request,
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: unknown,
): Promise<unknown> {
  const url = new URL(`/day35/api${path}`, caller.url);
  const route = url.pathname.slice("/day35/api".length);
  const send = (authorization: string | null) => {
    const headers = new Headers({ "Content-Type": "application/json" });
    if (authorization) headers.set("Authorization", authorization);
    return handlePlays(new Request(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), route, env);
  };

  let response = await send(caller.headers.get("Authorization"));
  if (response?.status === 401 && env.PLAYS_TOKEN) response = await send(`Bearer ${env.PLAYS_TOKEN}`);
  if (!response) throw new PlaysError(404, `No plays route for ${method} ${route}`);

  const data = (await response.json().catch(() => null)) as { error?: string; issues?: unknown } | null;
  if (!response.ok) {
    const issues = data?.issues ? ` ${JSON.stringify(data.issues)}` : "";
    throw new PlaysError(response.status, `${data?.error ?? `Plays answered ${response.status}`}${issues}`);
  }
  return data;
}

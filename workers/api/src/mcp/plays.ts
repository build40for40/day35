import { onBehalfOf } from "../auth/session.ts";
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
 * Calls the plays routes in process, as the tenant the MCP request already resolved to (from an API key or an
 * OAuth token). The `Authorization` header is only there so the plays code treats it as a real tenant.
 */
export async function callPlays(
  env: PlaysEnv,
  caller: Request,
  tenantId: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<unknown> {
  const url = new URL(`/day35/api${path}`, caller.url);
  const route = url.pathname.slice("/day35/api".length);
  const headers = new Headers({ "Content-Type": "application/json", Authorization: "Bearer mcp" });
  const request = onBehalfOf(new Request(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), tenantId);
  const response = await handlePlays(request, route, env);
  if (!response) throw new PlaysError(404, `No plays route for ${method} ${route}`);

  const data = (await response.json().catch(() => null)) as { error?: string; issues?: unknown } | null;
  if (!response.ok) {
    const issues = data?.issues ? ` ${JSON.stringify(data.issues)}` : "";
    throw new PlaysError(response.status, `${data?.error ?? `Plays answered ${response.status}`}${issues}`);
  }
  return data;
}

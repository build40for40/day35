import { handleAuth, withSession } from "./auth/index.ts";
import type { IngestMessage } from "./import/messages.ts";
import { consumeBatch, runDaily, servicesFromEnv, type PipelineEnv } from "./pipeline/index.ts";
import { handlePlays, type PlaysEnv } from "./plays/routes.ts";

const API = "/day35/api";

// The landing page runs on its own port in `pnpm dev`, so it needs CORS to reach the API locally.
const DEV_ORIGINS = new Set(["http://localhost:8787"]);

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function withCors(request: Request, response: Response): Response {
  const origin = request.headers.get("Origin");
  if (!origin || !DEV_ORIGINS.has(origin)) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  headers.set("Vary", "Origin");
  return new Response(response.body, { status: response.status, headers });
}

async function route(request: Request, env: PlaysEnv): Promise<Response> {
  const { pathname } = new URL(request.url);
  const route = pathname.startsWith(API) ? pathname.slice(API.length) || "/" : null;

  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  if (request.method === "GET" && route === "/health") return json({ ok: true });
  if (route) {
    const auth = await handleAuth(request, route, env);
    if (auth) return auth;
    const plays = await handlePlays(request, route, env);
    if (plays) return plays;
  }

  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(request, env): Promise<Response> {
    return withCors(request, withSession(request, await route(request, env)));
  },

  async queue(batch, env): Promise<void> {
    await consumeBatch(batch, env.DB, servicesFromEnv(env));
  },

  async scheduled(_controller, env, ctx): Promise<void> {
    ctx.waitUntil(runDaily(env.DB, servicesFromEnv(env)));
  },
} satisfies ExportedHandler<PlaysEnv & PipelineEnv, IngestMessage>;

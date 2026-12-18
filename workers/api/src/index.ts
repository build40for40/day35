import { handleAuth, requireTenant, withSession, type AuthEnv } from "./auth/index.ts";
import { workosFor } from "./auth/workos.ts";
import { readCookie, SESSION_COOKIE } from "./auth/session.ts";
import { ANALYTICS_CRON, collectAll, handleAnalytics } from "./analytics/index.ts";
import type { IngestMessage } from "./import/messages.ts";
import { handleImport } from "./import/routes.ts";
import { handleMcp } from "./mcp/index.ts";
import { handleOnboarding } from "./onboarding/index.ts";
import { isMcpHost, mcpHost } from "./mcp/oauth.ts";
import { consumeBatch, runDaily, servicesFromEnv, type PipelineEnv } from "./pipeline/index.ts";
import { handlePlays, type PlaysEnv } from "./plays/routes.ts";
import { handleSearch, vectorizeIndex, type SearchServices } from "./search/index.ts";
import { searchVoyage } from "./search/voyage.ts";
import { handleStore } from "./store/index.ts";

type ApiEnv = PlaysEnv & AuthEnv & PipelineEnv & { VOYAGE_API_KEY?: string; ANALYTICS_KEY_ENCRYPTION_KEY?: string };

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
  headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  headers.set("Vary", "Origin");
  return new Response(response.body, { status: response.status, headers });
}

// Everything here needs a tenant, from an API key or the session cookie.
const TENANT_ROUTES = /^\/(mcp|onboarding|import|vocabulary|search|assets|works|audience|topics|work-matches|gaps|related|analytics)(\/|$)/;

const searchServices = (env: ApiEnv): SearchServices | null =>
  env.VOYAGE_API_KEY ? { ...searchVoyage({ apiKey: env.VOYAGE_API_KEY }), vectors: vectorizeIndex(env.VECTORS) } : null;

const mcp = mcpHost({ workos: workosFor, search: searchServices });

async function tenantRoute(request: Request, route: string, env: ApiEnv): Promise<Response | null> {
  if (!TENANT_ROUTES.test(route)) return null;
  // With no credentials at all it's a 401 even while sign-in is off, so agents and bridges know to send a key.
  if (!request.headers.has("Authorization") && !readCookie(request, SESSION_COOKIE)) {
    return json({ error: "Send an API key as Authorization: Bearer <key>, or sign in" }, 401);
  }
  const auth = await requireTenant(request, env);
  if (auth instanceof Response) return auth;
  const { tenantId } = auth;

  if (route === "/mcp") return handleMcp({ env, tenantId, request, search: searchServices(env) });
  if (route.startsWith("/search/")) {
    const services = searchServices(env);
    if (!services) return json({ error: "Search isn't switched on yet" }, 503);
    return handleSearch(request, route, env, tenantId, services);
  }
  return (
    (await handleOnboarding(request, route, env, tenantId)) ??
    (await handleAnalytics(request, route, env, tenantId)) ??
    (await handleImport(request, route, env, tenantId)) ??
    (await handleStore(request, route, env, tenantId))
  );
}

async function route(request: Request, env: ApiEnv): Promise<Response> {
  const { pathname } = new URL(request.url);
  const route = pathname.startsWith(API) ? pathname.slice(API.length) || "/" : null;

  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  if (request.method === "GET" && route === "/health") return json({ ok: true });
  if (route) {
    const auth = await handleAuth(request, route, env);
    if (auth) return auth;
    const plays = await handlePlays(request, route, env);
    if (plays) return plays;
    const tenant = await tenantRoute(request, route, env);
    if (tenant) return tenant;
  }

  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    if (isMcpHost(request, env)) return mcp.fetch(request, env, ctx);
    return withCors(request, withSession(request, await route(request, env)));
  },

  async queue(batch, env): Promise<void> {
    await consumeBatch(batch, env.DB, servicesFromEnv(env));
  },

  async scheduled(controller, env, ctx): Promise<void> {
    if (controller.cron === ANALYTICS_CRON) ctx.waitUntil(collectAll(env.DB, { log: servicesFromEnv(env).log, encryptionKey: env.ANALYTICS_KEY_ENCRYPTION_KEY }));
    else ctx.waitUntil(runDaily(env.DB, servicesFromEnv(env)));
  },
} satisfies ExportedHandler<ApiEnv, IngestMessage>;

import OAuthProvider from "@cloudflare/workers-oauth-provider";
import type { Workos } from "../auth/workos.ts";
import { tenantForKey } from "../keys/keys.ts";
import type { PlaysEnv } from "../plays/routes.ts";
import type { SearchServices } from "../search/index.ts";
import { handleMcp } from "./server.ts";
import { AUTHORIZE_PATH, signIn, type McpProps, type SignInEnv } from "./signin.ts";

const KEY_PREFIX = "d35_";
const PROTECTED_RESOURCE_METADATA = "/.well-known/oauth-protected-resource";
const LANDING = "https://build40for40.com/day35/";

export type McpHostEnv = PlaysEnv & { MCP_RESOURCE: string };

export interface McpHostDeps {
  workos(env: McpHostEnv): Workos | null;
  search(env: McpHostEnv): SearchServices | null;
}

const wantsPage = (request: Request) =>
  (request.method === "GET" || request.method === "HEAD") && (request.headers.get("Accept") ?? "").includes("text/html");

/**
 * Everything on the MCP host (`MCP_RESOURCE`'s origin). The OAuth provider serves discovery, `/register` and `/token`,
 * checks the bearer on `/mcp` (its own tokens, or an API key through `resolveExternalToken`) and hands the rest to the
 * sign-in pages.
 */
export function mcpHost(deps: McpHostDeps) {
  let provider: OAuthProvider<McpHostEnv> | undefined;

  const providerFor = (env: McpHostEnv) =>
    (provider ??= new OAuthProvider<McpHostEnv>({
      apiRoute: env.MCP_RESOURCE,
      apiHandler: {
        fetch(request, env, ctx) {
          const { tenantId, userId } = ctx.props as McpProps;
          return handleMcp({ env, tenantId, request, search: deps.search(env), userId, workos: deps.workos(env) });
        },
      },
      defaultHandler: {
        async fetch(request, env) {
          return (await signIn(request, env as SignInEnv, deps.workos(env))) ?? Response.json({ error: "Not found" }, { status: 404 });
        },
      },
      authorizeEndpoint: AUTHORIZE_PATH,
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",
      clientIdMetadataDocumentEnabled: true,
      resourceMetadata: { resource: env.MCP_RESOURCE, resource_name: "Day 35" },
      async resolveExternalToken({ token, env }) {
        if (!token.startsWith(KEY_PREFIX)) return null;
        const tenantId = await tenantForKey(env.DB, token);
        if (!tenantId) return null;
        const props: McpProps = { tenantId, via: "key" };
        return { props, audience: env.MCP_RESOURCE };
      },
    }));

  return {
    fetch(request: Request, env: McpHostEnv, ctx: ExecutionContext): Promise<Response> | Response {
      const url = new URL(request.url);
      const resource = new URL(env.MCP_RESOURCE);
      // claude.ai has asked for the resource metadata at the root rather than under the resource's path (claude-ai-mcp#1277).
      if (url.pathname === PROTECTED_RESOURCE_METADATA) {
        return providerFor(env).fetch(new Request(new URL(`${PROTECTED_RESOURCE_METADATA}${resource.pathname}`, url), request), env, ctx);
      }
      if (url.pathname === "/") {
        if (wantsPage(request)) return Response.redirect(LANDING, 302);
        // ChatGPT calls whatever URL the connector was added with, and the bare host is an easy thing to paste.
        return providerFor(env).fetch(new Request(resource, request), env, ctx);
      }
      return providerFor(env).fetch(request, env, ctx);
    },
  };
}

export const isMcpHost = (request: Request, env: McpHostEnv) => new URL(request.url).host === new URL(env.MCP_RESOURCE).host;

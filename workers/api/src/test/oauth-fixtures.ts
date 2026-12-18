import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { fakeUser, FakeWorkos } from "../auth/fake-workos.ts";
import type { SignIn } from "../auth/workos.ts";
import { mcpHost } from "../mcp/oauth.ts";

export const MCP_ORIGIN = new URL(env.MCP_RESOURCE).origin;
export const CLIENT_REDIRECT_URI = "https://client.example/callback";

/** The MCP host with a fake WorkOS, the way the Worker serves it. */
export function fakeHost(workos = new FakeWorkos()) {
  const host = mcpHost({ workos: () => workos, search: () => null });
  return {
    workos,
    fetch: (url: string, init?: RequestInit) => host.fetch(new Request(url.startsWith("/") ? `${MCP_ORIGIN}${url}` : url, { redirect: "manual", ...init }), env, createExecutionContext()),
  };
}

export type FakeHost = ReturnType<typeof fakeHost>;

/** The `name=value` pairs the responses set, ready to send back as a Cookie header. */
export function cookiesFrom(...responses: Response[]): string {
  return responses
    .flatMap((r) => r.headers.getSetCookie())
    .map((cookie) => cookie.split(";")[0]!)
    .filter((pair) => !pair.endsWith("="))
    .join("; ");
}

/** The form action on the "signed in as" page, which carries that sign-in's state. */
export const accountAction = (html: string) =>
  (html.match(/action="([^"]+)"/)?.[1] ?? "").replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)));

export const consentHandle = (html: string) => html.match(/name="handle" value="([^"]+)"/)?.[1] ?? "";

export const form = (fields: Record<string, string>, cookie: string): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
  body: new URLSearchParams(fields),
});

export async function registerClient(host: FakeHost): Promise<string> {
  const response = await host.fetch("/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Fake MCP client", redirect_uris: [CLIENT_REDIRECT_URI], token_endpoint_auth_method: "none" }),
  });
  if (response.status !== 201) throw new Error(`Registration failed with ${response.status}`);
  return ((await response.json()) as { client_id: string }).client_id;
}

export async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const challenge = btoa(String.fromCharCode(...digest)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return { verifier, challenge };
}

export function authorizePath(clientId: string, challenge: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CLIENT_REDIRECT_URI,
    state: "client-state",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: env.MCP_RESOURCE,
  });
  return `/authorize?${params}`;
}

/** A WorkOS sign-in for a fake user, optionally already in an organization. */
export function fakeSignIn(organizationId?: string, email = "host@example.com"): SignIn {
  return { user: fakeUser({ email }), organizationId, refreshToken: "refresh_fake", sealedSession: "sealed_fake", sessionId: "session_fake" };
}

export async function exchangeCode(host: FakeHost, clientId: string, code: string, verifier: string): Promise<Response> {
  return host.fetch("/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: CLIENT_REDIRECT_URI, client_id: clientId, code_verifier: verifier, resource: env.MCP_RESOURCE }),
  });
}

/** Connects the way Claude would, from registration to token, signing in as `signIn`, and returns the access token. */
export async function connect(host: FakeHost, signIn: SignIn): Promise<string> {
  const clientId = await registerClient(host);
  const { verifier, challenge } = await pkce();
  const consent = await host.fetch(authorizePath(clientId, challenge));
  const approved = await host.fetch("/authorize", form({ handle: consentHandle(await consent.text()), decision: "approve" }, cookiesFrom(consent)));
  const state = new URL(approved.headers.get("Location")!).searchParams.get("state")!;
  const code = `code_${crypto.randomUUID()}`;
  host.workos.codes.set(code, signIn);
  const callback = await host.fetch(`/callback?code=${code}&state=${state}`, { headers: { Cookie: cookiesFrom(approved) } });
  const continued = await host.fetch(accountAction(await callback.text()), form({ decision: "continue" }, cookiesFrom(callback)));
  const back = new URL(continued.headers.get("Location")!);
  const token = await exchangeCode(host, clientId, back.searchParams.get("code")!, verifier);
  if (!token.ok) throw new Error(`Token exchange failed with ${token.status}`);
  return ((await token.json()) as { access_token: string }).access_token;
}

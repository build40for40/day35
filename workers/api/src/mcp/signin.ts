import { AuthorizationError, authorizationErrorRedirect, CimdFetchError, type ConsentDescription, type OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { tenantFor } from "../auth/routes.ts";
import { chooseOrganization, spacesOf, type Space } from "../auth/spaces.ts";
import { getTenant, lastSpace, rememberSpace } from "../db/index.ts";
import type { AuthEnv, AuthUser, Workos } from "../auth/workos.ts";

export const AUTHORIZE_PATH = "/authorize";
export const CALLBACK_PATH = "/callback";
export const ACCOUNT_PATH = "/account";
export const SWITCH_ACCOUNT_PATH = "/switch-account";
const SWITCH_COOKIE = "__Host-day35-switch";
const SIGN_IN_PATHS = new Set([AUTHORIZE_PATH, CALLBACK_PATH, ACCOUNT_PATH, SWITCH_ACCOUNT_PATH]);

/** What every MCP request gets as `ctx.props`, from an OAuth grant or an API key. */
export interface McpProps extends Record<string, unknown> {
  tenantId: string;
  via: "oauth" | "key";
  /** The WorkOS user who signed in, for OAuth grants. */
  userId?: string;
}

interface SignedIn {
  user: AuthUser;
  organizationId?: string;
  sessionId: string | null;
  client?: string;
}

export type SignInEnv = AuthEnv & { MCP_RESOURCE: string; OAUTH_PROVIDER: OAuthHelpers };

/**
 * Signs someone in for an MCP client: asks whether this client may use their space, sends them to AuthKit, shows who
 * came back signed in so they can switch account, then issues the client a code for a token bound to their tenant.
 * Answers null for anything but the sign-in routes.
 */
export async function signIn(request: Request, env: SignInEnv, workos: Workos | null): Promise<Response | null> {
  const url = new URL(request.url);
  if (!SIGN_IN_PATHS.has(url.pathname)) return null;
  if (!workos) return page(503, "Sign-in isn't switched on yet", "Try again a bit later.");
  try {
    if (url.pathname === CALLBACK_PATH) return request.method === "GET" ? await finish(request, env, workos) : methodNotAllowed("GET");
    if (url.pathname === ACCOUNT_PATH) return request.method === "POST" ? await chooseAccount(request, env, workos) : methodNotAllowed("POST");
    if (url.pathname === SWITCH_ACCOUNT_PATH) return request.method === "GET" ? switchAccount(request, env, workos) : methodNotAllowed("GET");
    if (request.method === "GET") return await askForConsent(request, env.OAUTH_PROVIDER);
    if (request.method === "POST") return await decide(request, env, workos);
    return methodNotAllowed("GET, POST");
  } catch (e) {
    if (e instanceof AuthorizationError && e.redirectTo) return redirect(e.redirectTo);
    if (e instanceof AuthorizationError) return page(400, "That sign-in didn't work", `Head back to the app and connect again. (${e.description})`);
    if (e instanceof CimdFetchError) return page(400, "That sign-in didn't work", "We couldn't check which app is asking. Head back to it and connect again.");
    throw e;
  }
}

const callbackUrl = (env: SignInEnv) => new URL(CALLBACK_PATH, env.MCP_RESOURCE).href;

async function askForConsent(request: Request, oauth: OAuthHelpers): Promise<Response> {
  const authRequest = await oauth.parseAuthRequest(request);
  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  consent.headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(consentPage(details, consent.handle), { headers: consent.headers });
}

async function decide(request: Request, env: SignInEnv, workos: Workos): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const form = await request.formData();
  const handle = String(form.get("handle") ?? "");
  if (form.get("decision") !== "approve") {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const approved = await oauth.approveConsent(request, handle);
  const { state, headers } = await oauth.beginUpstream(approved.request, { headers: approved.headers });
  headers.set("Location", workos.authorizationUrl(callbackUrl(env), state));
  return new Response(null, { status: 302, headers });
}

async function finish(request: Request, env: SignInEnv, workos: Workos): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const { request: original, headers } = await oauth.finishUpstream(request);
  const params = new URL(request.url).searchParams;
  const code = params.get("code");
  if (params.get("error") || !code) {
    headers.set("Location", authorizationErrorRedirect(original, "access_denied"));
    return new Response(null, { status: 302, headers });
  }
  const result = await workos.signIn(code, chooseOrganization(env.DB)).catch(() => null);
  if (!result) {
    console.error(JSON.stringify({ event: "mcp_sign_in_failed", client_id: original.clientId }));
    headers.set("Location", authorizationErrorRedirect(original, "server_error", "Signing in with WorkOS failed"));
    return new Response(null, { status: 302, headers });
  }
  const client = await oauth.describeConsent(original).then((details) => details.clientName, () => undefined);
  const data: SignedIn = { user: result.user, organizationId: result.organizationId, sessionId: result.sessionId, ...(client ? { client } : {}) };
  const { state } = await oauth.beginUpstream(original, { data, headers });
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Cache-Control", "no-store");
  const [spaces, last] = await Promise.all([spacesOf(env.DB, workos, data.user.id), lastSpace(env.DB, data.user.id)]);
  return new Response(accountPage(data, state, spaces, last), { headers });
}

/** AuthKit remembers whoever signed in last, so the person confirms the account here or signs out of AuthKit to pick another. */
async function chooseAccount(request: Request, env: SignInEnv, workos: Workos): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const form = await request.formData();
  const decision = form.get("decision");
  if (decision !== "continue" && decision !== "switch") return page(400, "That sign-in didn't work", "Head back to the app and connect again.");
  const { request: original, data, headers } = await oauth.finishUpstream<SignedIn>(request);

  if (decision === "switch") {
    const { state } = await oauth.beginUpstream(original, { headers });
    const returnTo = new URL(SWITCH_ACCOUNT_PATH, env.MCP_RESOURCE).href;
    headers.append("Set-Cookie", `${SWITCH_COOKIE}=${state}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`);
    headers.set("Location", data.sessionId ? workos.sessionLogoutUrl(data.sessionId, returnTo) : returnTo);
    console.log(JSON.stringify({ event: "mcp_switch_account", client_id: original.clientId }));
    return new Response(null, { status: 302, headers });
  }

  const picked = String(form.get("space") ?? "");
  const mine = picked && (await spacesOf(env.DB, workos, data.user.id)).some((s) => s.id === picked);
  const tenant = (mine ? await getTenant(env.DB, picked) : null) ?? (await tenantFor(env, workos, data.user, data.organizationId));
  await rememberSpace(env.DB, data.user.id, tenant.id);
  const props: McpProps = { tenantId: tenant.id, via: "oauth", userId: data.user.id };
  const { redirectTo } = await oauth.completeAuthorization({ request: original, userId: data.user.id, metadata: {}, scope: original.scope, props });
  console.log(JSON.stringify({ event: "mcp_sign_in", client_id: original.clientId, tenant_id: tenant.id }));
  headers.set("Location", redirectTo);
  return new Response(null, { status: 302, headers });
}

/** Where WorkOS lands after signing someone out to switch account: straight back to AuthKit, still in the same authorization. */
function switchAccount(request: Request, env: SignInEnv, workos: Workos): Response {
  const state = readCookie(request, SWITCH_COOKIE);
  if (!state) return page(400, "That sign-in timed out", "You're signed out. Head back to the app and connect again.");
  const headers = new Headers({
    Location: workos.authorizationUrl(callbackUrl(env), state),
    "Set-Cookie": `${SWITCH_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`,
    "Cache-Control": "no-store",
  });
  return new Response(null, { status: 302, headers });
}

function readCookie(request: Request, name: string): string | null {
  for (const pair of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, ...value] = pair.trim().split("=");
    if (key === name) return value.join("=") || null;
  }
  return null;
}

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,500&family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet">`;

const STYLE = `:root{color-scheme:dark}
body{font:400 15px/1.6 "IBM Plex Mono",ui-monospace,Menlo,monospace;max-width:32rem;margin:0 auto;padding:24px 20px 48px;color:#F1EEE7;background:#0B0B0C;overflow-wrap:break-word;-webkit-font-smoothing:antialiased}
.mark{display:flex;align-items:center;gap:9px;margin-bottom:32px;color:#C9A55C;font:500 11px/1.2 "IBM Plex Mono",ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase}.mark svg{width:20px;height:20px}
h1{font:500 clamp(1.9rem,8vw,2.4rem)/1.08 Newsreader,Georgia,serif;letter-spacing:-.015em;margin:0 0 16px}h1 strong{font-weight:500;color:#C9A55C}
p{color:#9C998F}strong{color:#F1EEE7;font-weight:500}.warn{color:#F1EEE7;border:1px solid #C9A55C;padding:12px 14px;border-radius:14px}
form{display:flex;gap:12px;flex-wrap:wrap;margin-top:28px}button{min-height:48px;padding:0 22px;border-radius:999px;border:1px solid rgba(143,176,214,.28);background:none;color:#F1EEE7;font:600 12px/1 "IBM Plex Mono",ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase;max-width:100%;overflow-wrap:anywhere;cursor:pointer}
button[value=approve],button.primary{background:#C9A55C;border-color:#C9A55C;color:#0B0B0C}
button:focus-visible{outline:2px solid #C9A55C;outline-offset:3px}
fieldset{flex-basis:100%;border:1px solid rgba(143,176,214,.28);border-radius:14px;padding:8px 16px 12px;margin:0}legend{padding:0 4px;color:#8FB0D6;font:500 11px/1.2 "IBM Plex Mono",ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase}
.space{display:flex;gap:10px;align-items:center;min-height:44px}.space span{color:#9C998F}input[type=radio]{accent-color:#C9A55C}`;

const MARK = `<div class="mark"><svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="11" fill="none" stroke="#F1EEE7" stroke-opacity=".25" stroke-width="3"/><path d="M16 5a11 11 0 0 1 11 11" fill="none" stroke="#C9A55C" stroke-width="3" stroke-linecap="round"/></svg>Plays</div>`;

function html(title: string, body: string): string {
  return `<!doctype html><html lang="en-GB"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title>${FONTS}<style>${STYLE}</style><body>${MARK}${body}</body></html>`;
}

function consentPage(details: ConsentDescription, handle: string): string {
  const name = escape(details.clientName);
  const who = details.clientDomain ? `It comes from <strong>${escape(details.clientDomain)}</strong>.` : "It picked its own name, so we can't vouch for it.";
  const local = details.redirectIsLoopback ? `<p class="warn">This hands access to an app on your computer. Only carry on if you just started connecting from it.</p>` : "";
  return html(
    `Connect ${details.clientName} to Day 35`,
    `<h1>Let ${name} into your content brain?</h1>
<p>${who} It'll be able to search your episodes and clips, find who could amplify them, tag things, log who you contacted, and read and save your plays. Nothing here ever messages anyone for you. Access goes to <strong>${escape(details.redirectHost)}</strong>.</p>
${local}<p>Next you'll sign in, so it opens your own space and nobody else's.</p>
<form method="post" action="${AUTHORIZE_PATH}"><input type="hidden" name="handle" value="${escape(handle)}">
<button name="decision" value="approve">Allow</button><button name="decision" value="deny">No thanks</button></form>`,
  );
}

function spaceChoice(spaces: Space[], last: string | null): string {
  if (spaces.length < 2) return "";
  const selected = spaces.some((s) => s.id === last) ? last : spaces[0]!.id;
  const options = spaces
    .map((s) => {
      const role = s.role === "owner" ? "yours" : "member";
      return `<label class="space"><input type="radio" name="space" value="${escape(s.id)}"${s.id === selected ? " checked" : ""}> ${escape(s.name)} <span>(${role})</span></label>`;
    })
    .join("");
  return `<fieldset><legend>Which space should it open?</legend>${options}</fieldset>`;
}

function accountPage(signedIn: SignedIn, state: string, spaces: Space[], last: string | null): string {
  const email = escape(signedIn.user.email);
  const into = signedIn.client ? escape(signedIn.client) : "the app";
  const action = `${ACCOUNT_PATH}?state=${encodeURIComponent(state)}`;
  const which = spaces.length > 1 ? "the space you pick" : "this account's space";
  return html(
    "Signed in to Day 35",
    `<h1>You're signed in as <strong>${email}</strong></h1>
<p>Carry on and ${into} opens ${which}. Not you, or want a different account? Sign out and pick another.</p>
<form method="post" action="${escape(action)}">${spaceChoice(spaces, last)}
<button name="decision" value="continue" class="primary">Continue as ${email}</button>
<button name="decision" value="switch">Sign out and switch</button></form>`,
  );
}

function page(status: number, title: string, message: string): Response {
  return new Response(html(title, `<h1>${escape(title)}</h1><p>${escape(message)}</p>`), {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
}

function methodNotAllowed(allow: string): Response {
  return new Response(null, { status: 405, headers: { Allow: allow } });
}

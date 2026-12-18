import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { FakeWorkos } from "../auth/fake-workos.ts";
import { MEMBER_ROLE, OWNER_ROLE } from "../auth/workos.ts";
import { getTenant, lastSpace, rememberSpace } from "../db/index.ts";
import {
  accountAction,
  authorizePath,
  CLIENT_REDIRECT_URI,
  consentHandle,
  cookiesFrom,
  exchangeCode,
  fakeHost,
  fakeSignIn,
  form,
  MCP_ORIGIN,
  pkce,
  registerClient,
  type FakeHost,
} from "../test/oauth-fixtures.ts";
import { keyedTenant } from "../test/store-fixtures.ts";

async function openConsent(host: FakeHost) {
  const clientId = await registerClient(host);
  const { verifier, challenge } = await pkce();
  const consent = await host.fetch(authorizePath(clientId, challenge));
  const html = await consent.text();
  return { clientId, verifier, consent, handle: consentHandle(html), html };
}

async function approve(host: FakeHost) {
  const opened = await openConsent(host);
  const approved = await host.fetch("/authorize", form({ handle: opened.handle, decision: "approve" }, cookiesFrom(opened.consent)));
  return { ...opened, approved, state: new URL(approved.headers.get("Location")!).searchParams.get("state")! };
}

describe("MCP sign-in", () => {
  it("asks first, on a page that can't be framed", async () => {
    const { consent, handle, html } = await openConsent(fakeHost());
    expect(consent.status).toBe(200);
    expect(consent.headers.get("X-Frame-Options")).toBe("DENY");
    expect(html).toContain("Let Fake MCP client into your content brain?");
    expect(handle).not.toBe("");
  });

  it("signs in with AuthKit, shows who it is, and gives the client a token for that tenant", async () => {
    const host = fakeHost();
    const tenant = await keyedTenant();
    const { clientId, verifier, approved, state } = await approve(host);
    const authkit = new URL(approved.headers.get("Location")!);
    expect(authkit.searchParams.get("redirect_uri")).toBe(`${MCP_ORIGIN}/callback`);

    host.workos.codes.set("code_alice", fakeSignIn(tenant.tenantId, "alice@example.com"));
    const callback = await host.fetch(`/callback?code=code_alice&state=${state}`, { headers: { Cookie: cookiesFrom(approved) } });
    expect(callback.status).toBe(200);
    expect(callback.headers.get("X-Frame-Options")).toBe("DENY");
    const page = await callback.text();
    expect(page).toContain("You're signed in as <strong>alice@example.com</strong>");

    const continued = await host.fetch(accountAction(page), form({ decision: "continue" }, cookiesFrom(callback)));
    expect(continued.status).toBe(302);
    const back = new URL(continued.headers.get("Location")!);
    expect(`${back.origin}${back.pathname}`).toBe(CLIENT_REDIRECT_URI);
    expect(back.searchParams.get("state")).toBe("client-state");
    expect(host.workos.created).toEqual([]);

    const token = await exchangeCode(host, clientId, back.searchParams.get("code")!, verifier);
    expect(token.status).toBe(200);
    expect(await token.json()).toMatchObject({ token_type: "bearer", access_token: expect.any(String), refresh_token: expect.any(String) });
  });

  it("lets someone in two spaces pick which one the client opens, starting from the last one used", async () => {
    const host = fakeHost(new FakeWorkos());
    const own = await keyedTenant("Robin's space");
    const joined = await keyedTenant("Fake Fund");
    const signIn = fakeSignIn(own.tenantId, "robin@example.com");
    host.workos.join(own.tenantId, signIn.user.id, OWNER_ROLE);
    host.workos.join(joined.tenantId, signIn.user.id, MEMBER_ROLE);
    await rememberSpace(env.DB, signIn.user.id, joined.tenantId);

    const { approved, state } = await approve(host);
    host.workos.codes.set("code_robin", signIn);
    const callback = await host.fetch(`/callback?code=code_robin&state=${state}`, { headers: { Cookie: cookiesFrom(approved) } });
    const page = await callback.text();
    expect(page).toContain("Which space should it open?");
    expect(page).toContain(`value="${joined.tenantId}" checked> Fake Fund <span>(member)</span>`);
    expect(page).toContain(`value="${own.tenantId}"> Robin&#39;s space <span>(yours)</span>`);

    const continued = await host.fetch(accountAction(page), form({ decision: "continue", space: own.tenantId }, cookiesFrom(callback)));
    expect(continued.status).toBe(302);
    expect(await lastSpace(env.DB, signIn.user.id)).toBe(own.tenantId);
  });

  it("ignores a picked space the person isn't in", async () => {
    const host = fakeHost();
    const own = await keyedTenant();
    const elsewhere = await keyedTenant();
    const signIn = fakeSignIn(own.tenantId, "robin@example.com");
    const { approved, state } = await approve(host);
    host.workos.codes.set("code_robin", signIn);
    const callback = await host.fetch(`/callback?code=code_robin&state=${state}`, { headers: { Cookie: cookiesFrom(approved) } });
    const page = await callback.text();
    expect(page).not.toContain("Which space");
    await host.fetch(accountAction(page), form({ decision: "continue", space: elsewhere.tenantId }, cookiesFrom(callback)));
    expect(await lastSpace(env.DB, signIn.user.id)).toBe(own.tenantId);
  });

  it("gives someone new a space of their own, as the website's sign-in does", async () => {
    const host = fakeHost();
    const { approved, state } = await approve(host);
    host.workos.codes.set("code_new", fakeSignIn(undefined, "newbie@example.com"));
    const callback = await host.fetch(`/callback?code=code_new&state=${state}`, { headers: { Cookie: cookiesFrom(approved) } });
    expect(host.workos.created).toEqual([]);
    await host.fetch(accountAction(await callback.text()), form({ decision: "continue" }, cookiesFrom(callback)));
    expect(host.workos.created).toHaveLength(1);
    expect(await getTenant(env.DB, host.workos.created[0]!.id)).toMatchObject({ name: "Robin's space" });
  });

  it("lets someone sign out of AuthKit and come back as someone else, in the same authorization", async () => {
    const host = fakeHost();
    const tenant = await keyedTenant();
    const { clientId, verifier, approved, state } = await approve(host);
    host.workos.codes.set("code_alice", fakeSignIn(undefined, "alice@example.com"));
    const asAlice = await host.fetch(`/callback?code=code_alice&state=${state}`, { headers: { Cookie: cookiesFrom(approved) } });

    const signedOut = await host.fetch(accountAction(await asAlice.text()), form({ decision: "switch" }, cookiesFrom(asAlice)));
    expect(signedOut.status).toBe(302);
    const logout = new URL(signedOut.headers.get("Location")!);
    expect(logout.searchParams.get("session_id")).toBe("session_fake");
    expect(logout.searchParams.get("return_to")).toBe(`${MCP_ORIGIN}/switch-account`);

    const again = await host.fetch("/switch-account", { headers: { Cookie: cookiesFrom(signedOut) } });
    const nextState = new URL(again.headers.get("Location")!).searchParams.get("state")!;
    expect(nextState).not.toBe(state);

    host.workos.codes.set("code_bob", fakeSignIn(tenant.tenantId, "bob@example.com"));
    const asBob = await host.fetch(`/callback?code=code_bob&state=${nextState}`, { headers: { Cookie: cookiesFrom(signedOut) } });
    const bobPage = await asBob.text();
    expect(bobPage).toContain("bob@example.com");
    const continued = await host.fetch(accountAction(bobPage), form({ decision: "continue" }, cookiesFrom(asBob)));
    const code = new URL(continued.headers.get("Location")!).searchParams.get("code")!;
    expect((await exchangeCode(host, clientId, code, verifier)).status).toBe(200);
    expect(host.workos.created).toEqual([]);
  });

  it("sends the client away with access_denied when the person says no", async () => {
    const host = fakeHost();
    const { consent, handle } = await openConsent(host);
    const denied = await host.fetch("/authorize", form({ handle, decision: "deny" }, cookiesFrom(consent)));
    expect(new URL(denied.headers.get("Location")!).searchParams.get("error")).toBe("access_denied");
  });

  it("refuses a callback in a browser that didn't start the sign-in", async () => {
    const host = fakeHost();
    const { state } = await approve(host);
    host.workos.codes.set("code_stolen", fakeSignIn());
    const response = await host.fetch(`/callback?code=code_stolen&state=${state}`);
    expect(response.status).toBe(400);
  });

  it("tells the client when WorkOS won't take the code", async () => {
    const host = fakeHost();
    const { approved, state } = await approve(host);
    const response = await host.fetch(`/callback?code=code_unknown&state=${state}`, { headers: { Cookie: cookiesFrom(approved) } });
    expect(new URL(response.headers.get("Location")!).searchParams.get("error")).toBe("server_error");
  });

  it("answers 503 while the WorkOS secrets are missing", async () => {
    expect((await exports.default.fetch(`${MCP_ORIGIN}/authorize`)).status).toBe(503);
  });
});

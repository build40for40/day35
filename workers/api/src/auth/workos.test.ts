import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { workosFor } from "./workos.ts";

const secrets = { WORKOS_API_KEY: "sk_test_fake", WORKOS_CLIENT_ID: "client_test_fake", WORKOS_COOKIE_PASSWORD: "a".repeat(32) };

describe("workosFor", () => {
  it("is off until every WorkOS secret is set", () => {
    expect(workosFor(env)).toBeNull();
    expect(workosFor({ ...env, ...secrets, WORKOS_COOKIE_PASSWORD: "" })).toBeNull();
  });

  it("builds the AuthKit sign-in URL", () => {
    const url = new URL(workosFor({ ...env, ...secrets })!.authorizationUrl("https://build40for40.com/day35/api/auth/callback", "state_1"));
    expect(url.searchParams.get("provider")).toBe("authkit");
    expect(url.searchParams.get("client_id")).toBe("client_test_fake");
    expect(url.searchParams.get("redirect_uri")).toBe("https://build40for40.com/day35/api/auth/callback");
    expect(url.searchParams.get("state")).toBe("state_1");
  });
});

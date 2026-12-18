import type { AuthUser, SessionCheck, SignIn, Workos } from "./workos.ts";

export const fakeUser = (overrides: Partial<AuthUser> = {}): AuthUser => ({
  id: `user_test_${crypto.randomUUID().replaceAll("-", "")}`,
  email: "host@example.com",
  firstName: "Robin",
  lastName: "Tester",
  ...overrides,
});

/** An in-memory WorkOS for tests: sessions, sign-in codes and memberships are whatever the test sets. */
export class FakeWorkos implements Workos {
  sessions = new Map<string, SessionCheck>();
  codes = new Map<string, SignIn>();
  memberships = new Map<string, string[]>();
  created: { id: string; name: string }[] = [];
  admins: { organizationId: string; userId: string }[] = [];

  authorizationUrl(redirectUri: string, state: string): string {
    return `https://auth.example.com/authorize?redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`;
  }

  async signIn(code: string): Promise<SignIn> {
    const signIn = this.codes.get(code);
    if (!signIn) throw new Error("invalid_grant");
    return signIn;
  }

  async switchOrganization(_refreshToken: string, organizationId: string): Promise<string> {
    return `sealed_for_${organizationId}`;
  }

  async checkSession(sealedSession: string): Promise<SessionCheck> {
    return this.sessions.get(sealedSession) ?? { ok: false };
  }

  async logoutUrl(_sealedSession: string, returnTo: string): Promise<string> {
    return `https://auth.example.com/logout?return_to=${encodeURIComponent(returnTo)}`;
  }

  sessionLogoutUrl(sessionId: string, returnTo: string): string {
    return `https://auth.example.com/logout?session_id=${sessionId}&return_to=${encodeURIComponent(returnTo)}`;
  }

  async organizationIdsFor(userId: string): Promise<string[]> {
    return this.memberships.get(userId) ?? [];
  }

  async createOrganization(name: string): Promise<{ id: string; name: string }> {
    const org = { id: `org_test_${crypto.randomUUID().replaceAll("-", "")}`, name };
    this.created.push(org);
    return org;
  }

  async addAdmin(organizationId: string, userId: string): Promise<void> {
    this.admins.push({ organizationId, userId });
  }
}

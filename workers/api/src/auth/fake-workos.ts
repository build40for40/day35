import { MEMBER_ROLE, OWNER_ROLE, type AuthUser, type ChooseOrganization, type Membership, type SessionCheck, type SignIn, type Workos } from "./workos.ts";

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
  /** Codes for someone WorkOS asks to pick an organization. They sign in to whichever one `choose` returns. */
  selections = new Map<string, { user: AuthUser; organizationIds: string[] }>();
  refuseSwitch = false;
  memberships = new Map<string, string[]>();
  created: { id: string; name: string }[] = [];
  admins: { organizationId: string; userId: string }[] = [];
  /** Organization id to its memberships. `addAdmin` and `addMember` fill it, and tests can too. */
  members = new Map<string, Membership[]>();
  users = new Map<string, AuthUser>();

  authorizationUrl(redirectUri: string, state: string): string {
    return `https://auth.example.com/authorize?redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`;
  }

  async signIn(code: string, choose: ChooseOrganization): Promise<SignIn> {
    const selection = this.selections.get(code);
    if (selection) {
      const organizationId = await choose(selection.user, selection.organizationIds);
      return { user: selection.user, organizationId, refreshToken: "refresh_selected", sealedSession: `sealed_signed_in_${organizationId}`, sessionId: null };
    }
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

  async switchSession(_sealedSession: string, organizationId: string): Promise<string | null> {
    return this.refuseSwitch ? null : `sealed_for_${organizationId}`;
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

  async rolesFor(userId: string): Promise<{ organizationId: string; role: string }[]> {
    return (this.memberships.get(userId) ?? []).map((organizationId) => ({
      organizationId,
      role: this.members.get(organizationId)?.find((m) => m.user.id === userId)?.role ?? MEMBER_ROLE,
    }));
  }

  async createOrganization(name: string): Promise<{ id: string; name: string }> {
    const org = { id: `org_test_${crypto.randomUUID().replaceAll("-", "")}`, name };
    this.created.push(org);
    return org;
  }

  async addAdmin(organizationId: string, userId: string): Promise<void> {
    this.admins.push({ organizationId, userId });
    this.join(organizationId, userId, OWNER_ROLE);
  }

  async addMember(organizationId: string, userId: string): Promise<void> {
    this.join(organizationId, userId, MEMBER_ROLE);
  }

  async listMembers(organizationId: string): Promise<Membership[]> {
    return this.members.get(organizationId) ?? [];
  }

  async removeMember(organizationId: string, membershipId: string): Promise<boolean> {
    const members = this.members.get(organizationId) ?? [];
    const removed = members.find((m) => m.id === membershipId);
    if (!removed) return false;
    this.members.set(organizationId, members.filter((m) => m !== removed));
    this.memberships.set(removed.user.id, (this.memberships.get(removed.user.id) ?? []).filter((id) => id !== organizationId));
    return true;
  }

  /** Adds a membership, for a user from `users` or a fresh fake one. */
  join(organizationId: string, userId: string, role: string): Membership {
    const membership: Membership = {
      id: `om_test_${crypto.randomUUID().replaceAll("-", "")}`,
      user: this.users.get(userId) ?? fakeUser({ id: userId }),
      role,
      createdAt: new Date().toISOString(),
    };
    this.members.set(organizationId, [...(this.members.get(organizationId) ?? []), membership]);
    this.memberships.set(userId, [...(this.memberships.get(userId) ?? []), organizationId]);
    return membership;
  }
}

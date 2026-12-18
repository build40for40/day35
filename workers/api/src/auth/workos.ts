import { AuthenticationException, WorkOS } from "@workos-inc/node";

export type AuthEnv = Env & {
  WORKOS_API_KEY?: string;
  WORKOS_CLIENT_ID?: string;
  WORKOS_COOKIE_PASSWORD?: string;
};

export interface AuthUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
}

export interface SignIn {
  user: AuthUser;
  organizationId?: string;
  refreshToken: string;
  sealedSession: string;
  /** The AuthKit session, from the access token's `sid`, for ending it with `sessionLogoutUrl`. */
  sessionId: string | null;
}

/** `sealedSession` is set when the access token had expired and the session was refreshed. */
export type SessionCheck =
  | { ok: true; user: AuthUser; organizationId?: string; role?: string; sealedSession?: string }
  | { ok: false };

/** The WorkOS role that makes someone a tenant's owner. Everyone else joins with `member`. */
export const OWNER_ROLE = "admin";
export const MEMBER_ROLE = "member";

/** Picks the organization to finish signing in to, when WorkOS asks someone in several which one they want. */
export type ChooseOrganization = (user: AuthUser, organizationIds: string[]) => Promise<string>;

export interface Membership {
  id: string;
  user: AuthUser;
  role: string;
  createdAt: string;
}

/** The slice of WorkOS the API uses, so tests can swap in a fake. */
export interface Workos {
  authorizationUrl(redirectUri: string, state: string): string;
  signIn(code: string, choose: ChooseOrganization): Promise<SignIn>;
  /** Reseals the session for another organization, using the refresh token from sign-in. */
  switchOrganization(refreshToken: string, organizationId: string): Promise<string>;
  checkSession(sealedSession: string): Promise<SessionCheck>;
  /** Refreshes a session into another of the user's organizations. Null when WorkOS refuses. */
  switchSession(sealedSession: string, organizationId: string): Promise<string | null>;
  logoutUrl(sealedSession: string, returnTo: string): Promise<string | null>;
  /** Ends an AuthKit session, then sends the browser to `returnTo`, which must be one of the client's logout URIs. */
  sessionLogoutUrl(sessionId: string, returnTo: string): string;
  organizationIdsFor(userId: string): Promise<string[]>;
  rolesFor(userId: string): Promise<{ organizationId: string; role: string }[]>;
  createOrganization(name: string): Promise<{ id: string; name: string }>;
  addAdmin(organizationId: string, userId: string): Promise<void>;
  addMember(organizationId: string, userId: string): Promise<void>;
  listMembers(organizationId: string): Promise<Membership[]>;
  /** False when the membership doesn't exist or belongs to another organization. */
  removeMember(organizationId: string, membershipId: string): Promise<boolean>;
}

function sessionIdOf(accessToken: string): string | null {
  try {
    const { sid } = JSON.parse(atob((accessToken.split(".")[1] ?? "").replaceAll("-", "+").replaceAll("_", "/"))) as { sid?: unknown };
    return typeof sid === "string" && sid ? sid : null;
  } catch {
    return null;
  }
}

const user = ({ id, email, firstName, lastName }: AuthUser): AuthUser => ({ id, email, firstName, lastName });

/** Null when any WorkOS secret is missing, so routes can answer 503. */
export function workosFor(env: AuthEnv): Workos | null {
  const { WORKOS_API_KEY: apiKey, WORKOS_CLIENT_ID: clientId, WORKOS_COOKIE_PASSWORD: cookiePassword } = env;
  if (!apiKey || !clientId || !cookiePassword) return null;

  const workos = new WorkOS(apiKey, { clientId });
  const users = workos.userManagement;
  const session = { sealSession: true, cookiePassword };
  const load = (sessionData: string) => users.loadSealedSession({ sessionData, cookiePassword });

  return {
    authorizationUrl: (redirectUri, state) => users.getAuthorizationUrl({ provider: "authkit", clientId, redirectUri, state }),

    async signIn(code, choose) {
      const auth = await users.authenticateWithCode({ code, clientId, session }).catch(async (error: unknown) => {
        if (!(error instanceof AuthenticationException) || error.code !== "organization_selection_required") throw error;
        const { organizations, user: selecting } = error.rawData;
        const pendingAuthenticationToken = error.pendingAuthenticationToken;
        if (!organizations?.length || !selecting || !pendingAuthenticationToken) throw error;
        const { id, email, first_name, last_name } = selecting;
        const organizationId = await choose({ id, email, firstName: first_name, lastName: last_name }, organizations.map((o) => o.id));
        return users.authenticateWithOrganizationSelection({ pendingAuthenticationToken, organizationId, clientId, session });
      });
      if (!auth.sealedSession) throw new Error("WorkOS returned no sealed session");
      return {
        user: user(auth.user),
        organizationId: auth.organizationId,
        refreshToken: auth.refreshToken,
        sealedSession: auth.sealedSession,
        sessionId: sessionIdOf(auth.accessToken),
      };
    },

    async switchOrganization(refreshToken, organizationId) {
      const auth = await users.authenticateWithRefreshToken({ refreshToken, organizationId, clientId, session });
      if (!auth.sealedSession) throw new Error("WorkOS returned no sealed session");
      return auth.sealedSession;
    },

    async checkSession(sealedSession) {
      const cookie = load(sealedSession);
      const auth = await cookie.authenticate();
      if (auth.authenticated) return { ok: true, user: user(auth.user), organizationId: auth.organizationId, role: auth.role };
      if (String(auth.reason) !== "invalid_jwt") return { ok: false };

      const refreshed = await cookie.refresh({ cookiePassword }).catch(() => null);
      if (!refreshed?.authenticated || !refreshed.sealedSession) return { ok: false };
      return { ok: true, user: user(refreshed.user), organizationId: refreshed.organizationId, role: refreshed.role, sealedSession: refreshed.sealedSession };
    },

    async switchSession(sealedSession, organizationId) {
      const refreshed = await load(sealedSession).refresh({ cookiePassword, organizationId }).catch(() => null);
      return refreshed?.authenticated && refreshed.sealedSession ? refreshed.sealedSession : null;
    },

    logoutUrl: (sealedSession, returnTo) => load(sealedSession).getLogoutUrl({ returnTo }).catch(() => null),

    sessionLogoutUrl: (sessionId, returnTo) => users.getLogoutUrl({ sessionId, returnTo }),

    async organizationIdsFor(userId) {
      const memberships = await users.listOrganizationMemberships({ userId, statuses: ["active"] });
      return memberships.data.map((m) => m.organizationId);
    },

    async rolesFor(userId) {
      const memberships = await users.listOrganizationMemberships({ userId, statuses: ["active"], limit: 100 });
      return (await memberships.autoPagination()).map((m) => ({ organizationId: m.organizationId, role: m.role.slug }));
    },

    async createOrganization(name) {
      const org = await workos.organizations.createOrganization({ name, metadata: { app: "day35" } });
      return { id: org.id, name: org.name };
    },

    async addAdmin(organizationId, userId) {
      await users.createOrganizationMembership({ organizationId, userId, roleSlug: OWNER_ROLE });
    },

    async addMember(organizationId, userId) {
      await users.createOrganizationMembership({ organizationId, userId, roleSlug: MEMBER_ROLE });
    },

    async listMembers(organizationId) {
      const memberships = await users.listOrganizationMemberships({ organizationId, statuses: ["active"], limit: 100 });
      const all = await memberships.autoPagination();
      return Promise.all(
        all.map(async (m) => ({
          id: m.id,
          user: user(m.user ?? (await users.getUser(m.userId))),
          role: m.role.slug,
          createdAt: new Date(m.createdAt).toISOString(),
        })),
      );
    },

    async removeMember(organizationId, membershipId) {
      const membership = await users.getOrganizationMembership(membershipId).catch(() => null);
      if (membership?.organizationId !== organizationId) return false;
      await users.deleteOrganizationMembership(membershipId);
      return true;
    },
  };
}

import { OWNER_ROLE, type AuthUser, type Workos } from "../auth/workos.ts";

const SITE = "https://build40for40.com";

export class MemberError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface MemberSummary {
  id: string;
  user_id: string;
  email: string;
  name: string | null;
  role: "owner" | "member";
  joined_at: string;
  you: boolean;
}

/** On the site's origin, since the MCP host serves no pages. */
export const joinUrl = (token: string, origin = SITE) => new URL(`/day35/join/?invite=${token}`, origin).toString();

export async function listMembers(workos: Workos, tenantId: string, youId: string): Promise<MemberSummary[]> {
  return (await workos.listMembers(tenantId)).map((m) => ({
    id: m.id,
    user_id: m.user.id,
    email: m.user.email,
    name: [m.user.firstName, m.user.lastName].filter(Boolean).join(" ") || null,
    role: m.role === OWNER_ROLE ? "owner" : "member",
    joined_at: m.createdAt,
    you: m.user.id === youId,
  }));
}

/** Throws a 404 for a membership outside the tenant, and a 400 for the owner. */
export async function removeMember(workos: Workos, tenantId: string, membershipId: string): Promise<void> {
  const member = (await workos.listMembers(tenantId)).find((m) => m.id === membershipId);
  if (!member) throw new MemberError(404, `No member ${membershipId} in this space`);
  if (member.role === OWNER_ROLE) throw new MemberError(400, "The owner can't be removed");
  if (!(await workos.removeMember(tenantId, membershipId))) throw new MemberError(404, `No member ${membershipId} in this space`);
}

/** The user, when they own the tenant. */
export async function ownerOf(workos: Workos, tenantId: string, userId: string): Promise<AuthUser | null> {
  const membership = (await workos.listMembers(tenantId)).find((m) => m.user.id === userId);
  return membership?.role === OWNER_ROLE ? membership.user : null;
}

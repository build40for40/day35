import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AuthUser, Workos } from "../auth/workos.ts";
import type { TenantDb } from "../db/index.ts";
import { createInvite, listOpenInvites, revokeInvite } from "../members/invites.ts";
import { joinUrl, listMembers, MemberError, ownerOf, removeMember } from "../members/members.ts";
import { SIGNED_IN } from "./security.ts";

export interface MembersContext {
  db: TenantDb;
  workos: Workos | null;
  /** The signed-in user behind an OAuth grant. Absent for API keys. */
  userId?: string;
}

const id = z.string().trim().min(1).max(200);
const OWNER_ONLY = "Only the space's owner can call this, signed in to this connector (not with an API key).";

/** The tools an owner uses to manage who's in their space by asking an agent, as on the Members page. */
export function registerMembers(server: McpServer, ctx: MembersContext, run: (work: () => Promise<unknown>) => Promise<CallToolResult>): void {
  const { db, userId } = ctx;

  async function owner(): Promise<{ workos: Workos; user: AuthUser }> {
    if (!userId) throw new MemberError(403, "Managing members needs the owner signed in to this connector. An API key can't do it");
    if (!ctx.workos) throw new MemberError(503, "Sign-in isn't switched on yet");
    const user = await ownerOf(ctx.workos, db.tenantId, userId);
    if (!user) throw new MemberError(403, "Only the owner of this space can manage its members");
    return { workos: ctx.workos, user };
  }

  server.registerTool(
    "list_members",
    {
      _meta: SIGNED_IN,
      title: "List members",
      description: `Everyone in the creator's space: name, email, role (one owner, everyone else a member), when they joined, and \`you\` for the caller. ${OWNER_ONLY}`,
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    () =>
      run(async () => {
        const { workos, user } = await owner();
        return { members: await listMembers(workos, db.tenantId, user.id) };
      }),
  );

  server.registerTool(
    "remove_member",
    {
      _meta: SIGNED_IN,
      title: "Remove member",
      description:
        "Take a member out of the space, by the `id` from list_members. They lose access within a few minutes. The owner can't be removed. " +
        `Confirm the name with the creator first. ${OWNER_ONLY}`,
      inputSchema: z.object({ member_id: id }),
      annotations: { destructiveHint: true },
    },
    ({ member_id }) =>
      run(async () => {
        const { workos } = await owner();
        await removeMember(workos, db.tenantId, member_id);
        return { removed: member_id };
      }),
  );

  server.registerTool(
    "list_invites",
    {
      _meta: SIGNED_IN,
      title: "List invites",
      description: `The space's invite links nobody has used yet, with their label and when they expire. The links themselves are never shown again. ${OWNER_ONLY}`,
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    () =>
      run(async () => {
        await owner();
        return { invites: await listOpenInvites(db) };
      }),
  );

  server.registerTool(
    "create_invite",
    {
      _meta: SIGNED_IN,
      title: "Create invite",
      description:
        "Make a one-time link that joins one person to the space as a member when they sign in from it. It lasts 7 days. " +
        "Returns the `url` once, for the creator to send themselves (on WhatsApp or anywhere): nothing here sends it. " +
        `Only make one when the creator asks, one per person, with their name as the label. ${OWNER_ONLY}`,
      inputSchema: z.object({ label: z.string().trim().max(100).optional().describe("Who it's for, like 'Sam'") }),
    },
    ({ label }) =>
      run(async () => {
        const { user } = await owner();
        const { token, ...invite } = await createInvite(db, user, label || null);
        return { ...invite, url: joinUrl(token) };
      }),
  );

  server.registerTool(
    "revoke_invite",
    {
      _meta: SIGNED_IN,
      title: "Revoke invite",
      description: `Kill an unused invite link, by the \`id\` from list_invites or create_invite, so nobody can join with it. ${OWNER_ONLY}`,
      inputSchema: z.object({ invite_id: id }),
      annotations: { destructiveHint: true },
    },
    ({ invite_id }) =>
      run(async () => {
        await owner();
        if (!(await revokeInvite(db, invite_id))) throw new MemberError(404, `No open invite ${invite_id}`);
        return { revoked: invite_id };
      }),
  );
}

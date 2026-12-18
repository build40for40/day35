import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { FakeWorkos, fakeUser } from "../auth/fake-workos.ts";
import { OWNER_ROLE } from "../auth/workos.ts";
import { seedTenant } from "../test/seed.ts";
import { acceptInvite, createInvite, previewInvite } from "./invites.ts";

async function invited() {
  const { tenantId, db } = await seedTenant();
  const workos = new FakeWorkos();
  const owner = fakeUser();
  workos.join(tenantId, owner.id, OWNER_ROLE);
  const { token } = await createInvite(db, owner, null);
  return { tenantId, db, workos, owner, token };
}

describe("acceptInvite", () => {
  it("makes the user a member and uses the link up", async () => {
    const { tenantId, workos, token } = await invited();
    const guest = fakeUser();

    expect(await acceptInvite(env.DB, workos, token, guest)).toMatchObject({ id: tenantId });
    expect((await workos.listMembers(tenantId)).find((m) => m.user.id === guest.id)?.role).toBe("member");
    expect(await previewInvite(env.DB, token)).toBeNull();
    expect(await acceptInvite(env.DB, workos, token, fakeUser())).toBeNull();
  });

  it("lets an existing member through without using the link", async () => {
    const { tenantId, workos, owner, token } = await invited();
    expect(await acceptInvite(env.DB, workos, token, owner)).toMatchObject({ id: tenantId });
    expect(await previewInvite(env.DB, token)).not.toBeNull();
  });

  it("refuses an expired link", async () => {
    const { db, workos, token } = await invited();
    await db.run("UPDATE invites SET expires_at = ?2 WHERE tenant_id = ?1", "2020-01-01T00:00:00.000Z");
    expect(await acceptInvite(env.DB, workos, token, fakeUser())).toBeNull();
  });

  it("reopens the link when WorkOS fails to add the member", async () => {
    const { workos, token } = await invited();
    workos.addMember = () => Promise.reject(new Error("WorkOS is down"));
    await expect(acceptInvite(env.DB, workos, token, fakeUser())).rejects.toThrow("WorkOS is down");
    expect(await previewInvite(env.DB, token)).not.toBeNull();
  });
});

import { env } from "cloudflare:workers";
import { ensureTenant, forTenant, type TenantDb } from "../db/index.ts";

export interface SeededTenant {
  tenantId: string;
  db: TenantDb;
}

/**
 * A fresh fake tenant in the test database, with a small vocabulary: two topics, two shows and
 * three relationships. Each call gets its own tenant id, so tests never see each other's rows.
 */
export async function seedTenant(name = "Test Fund"): Promise<SeededTenant> {
  const tenantId = `org_test_${crypto.randomUUID().replaceAll("-", "")}`;
  await ensureTenant(env.DB, tenantId, name);
  const db = forTenant(env.DB, tenantId);

  await db.batch([
    db.prepare(
      `INSERT INTO topics (tenant_id, id, label_en, label_fr, belongs, not_belongs) VALUES
        (?1, 'fundraising', 'Fundraising', 'Levée de fonds', 'Raising money from investors.', 'Revenue or sales.'),
        (?1, 'deeptech', 'Deep tech', 'Deep tech', 'Science-based startups and research.', NULL)`,
    ),
    db.prepare(
      `INSERT INTO shows (tenant_id, id, label, language) VALUES
        (?1, 'test_show', 'The Test Show', 'en'),
        (?1, 'le_test', 'Le Test', 'fr')`,
    ),
    db.prepare(
      `INSERT INTO relationships (tenant_id, id, label) VALUES
        (?1, 'lp', 'LP'),
        (?1, 'portfolio_founder', 'Portfolio founder'),
        (?1, 'none', 'None')`,
    ),
  ]);

  return { tenantId, db };
}

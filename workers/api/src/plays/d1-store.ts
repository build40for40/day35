import { forTenant, fromJson, toJson, type TenantDb } from "../db/index.ts";
import type { ActionUpdate, NewRun, Occasion, Play, PlayAction, PlayUpdate } from "./schema.ts";
import { addDays, londonDate } from "./time.ts";
import type { PlayStore } from "./store.ts";

type PlayRow = {
  tenant_id: string;
  id: string;
  run_date: string;
  rank: number;
  rung: Play["rung"];
  headline: string;
  why_now: string;
  trigger_kind: Play["trigger"]["kind"];
  trigger_label: string;
  trigger_url: string | null;
  trigger_date: string | null;
  asset: string | null;
  status: Play["status"];
  skip_reason: Play["skip_reason"];
  skip_note: string | null;
  created_at: string;
  updated_at: string;
};

type ActionRow = Omit<PlayAction, "audience_size"> & { play_id: string; ordinal: number; audience_size: number | null };

type OccasionRow = Omit<Occasion, "topics" | "asset_ids" | "audience_member_ids"> & {
  topics: string;
  asset_ids: string;
  audience_member_ids: string;
};

function toAction(row: ActionRow): PlayAction {
  return {
    id: row.id,
    reach: row.reach,
    channel: row.channel,
    audience_label: row.audience_label,
    audience_member_id: row.audience_member_id,
    segment: row.segment,
    audience_size: row.audience_size,
    why: row.why,
    draft: row.draft,
    follows: row.follows,
    status: row.status,
    outcome: row.outcome,
    updated_at: row.updated_at,
  };
}

function toPlay(row: PlayRow, actions: PlayAction[]): Play {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    run_date: row.run_date,
    rank: row.rank,
    rung: row.rung,
    headline: row.headline,
    why_now: row.why_now,
    trigger: { kind: row.trigger_kind, label: row.trigger_label, url: row.trigger_url, date: row.trigger_date },
    asset: row.asset === null ? null : fromJson<Play["asset"]>(row.asset),
    status: row.status,
    skip_reason: row.skip_reason,
    skip_note: row.skip_note,
    actions,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

const untouched = (play: Play) => play.status === "open" && play.actions.every((a) => a.status === "open");

/** The plays store on D1, for every real tenant. The demo tenant stays on `MemoryPlayStore` and its fixtures. */
export class D1PlayStore implements PlayStore {
  constructor(private readonly d1: D1Database) {}

  private db(tenantId: string): TenantDb {
    return forTenant(this.d1, tenantId);
  }

  /** Loads the actions for these play rows in one query and joins them on. */
  private async withActions(db: TenantDb, rows: PlayRow[]): Promise<Play[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const marks = ids.map((_, i) => `?${i + 2}`).join(", ");
    const actions = await db.all<ActionRow>(
      `SELECT * FROM play_actions WHERE tenant_id = ?1 AND play_id IN (${marks}) ORDER BY play_id, ordinal`,
      ...ids,
    );
    const byPlay = new Map<string, PlayAction[]>();
    for (const a of actions) byPlay.set(a.play_id, [...(byPlay.get(a.play_id) ?? []), toAction(a)]);
    return rows.map((r) => toPlay(r, byPlay.get(r.id) ?? []));
  }

  async listPlays(tenantId: string, filter: { runDate?: string; assetId?: string }) {
    const db = this.db(tenantId);
    const where = ["tenant_id = ?1"];
    const params: string[] = [];
    if (filter.runDate) where.push(`run_date = ?${params.push(filter.runDate) + 1}`);
    if (filter.assetId) where.push(`asset_id = ?${params.push(filter.assetId) + 1}`);
    const rows = await db.all<PlayRow>(`SELECT * FROM plays WHERE ${where.join(" AND ")} ORDER BY run_date DESC, rank LIMIT 200`, ...params);
    return this.withActions(db, rows);
  }

  async getPlay(tenantId: string, id: string) {
    const db = this.db(tenantId);
    const row = await db.first<PlayRow>("SELECT * FROM plays WHERE tenant_id = ?1 AND id = ?2", id);
    return row ? (await this.withActions(db, [row]))[0]! : null;
  }

  async saveRun(tenantId: string, run: NewRun, now = new Date()) {
    const db = this.db(tenantId);
    const runDate = run.run_date ?? londonDate(now);
    const stamp = now.toISOString();

    const sameDay = await this.listPlays(tenantId, { runDate });
    const stale = sameDay.filter(untouched);
    const firstRank = sameDay.length - stale.length + 1;

    const statements: D1PreparedStatement[] = stale.flatMap((p) => [
      db.prepare("DELETE FROM play_actions WHERE tenant_id = ?1 AND play_id = ?2", p.id),
      db.prepare("DELETE FROM plays WHERE tenant_id = ?1 AND id = ?2", p.id),
    ]);

    const newIds = run.plays.map(() => crypto.randomUUID());
    run.plays.forEach((input, i) => {
      const playId = newIds[i]!;
      const ids = input.actions.map(() => crypto.randomUUID());
      statements.push(
        db.prepare(
          `INSERT INTO plays (tenant_id, id, run_date, rank, rung, headline, why_now, trigger_kind, trigger_label, trigger_url, trigger_date,
             asset_id, asset, status, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'open', ?14, ?14)`,
          playId,
          runDate,
          firstRank + i,
          input.rung,
          input.headline,
          input.why_now,
          input.trigger.kind,
          input.trigger.label,
          input.trigger.url,
          input.trigger.date,
          input.asset?.id ?? null,
          input.asset ? toJson(input.asset) : null,
          stamp,
        ),
        ...input.actions.map((a, n) =>
          db.prepare(
            `INSERT INTO play_actions (tenant_id, id, play_id, ordinal, reach, channel, audience_label, audience_member_id, segment,
               audience_size, why, draft, follows, status, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'open', ?14)`,
            ids[n]!,
            playId,
            n,
            a.reach,
            a.channel,
            a.audience_label,
            a.audience_member_id,
            a.segment,
            a.audience_size,
            a.why,
            a.draft,
            a.follows === null ? null : ids[a.follows]!,
            stamp,
          ),
        ),
      );
    });

    await db.batch(statements);
    const saved = await this.listPlays(tenantId, { runDate });
    return newIds.map((id) => saved.find((p) => p.id === id)!);
  }

  async updatePlay(tenantId: string, id: string, update: PlayUpdate, now = new Date()) {
    const skipped = update.status === "skipped";
    await this.db(tenantId).run(
      "UPDATE plays SET status = ?3, skip_reason = ?4, skip_note = ?5, updated_at = ?6 WHERE tenant_id = ?1 AND id = ?2",
      id,
      update.status,
      skipped ? update.reason : null,
      skipped ? update.note : null,
      now.toISOString(),
    );
    return this.getPlay(tenantId, id);
  }

  async updateAction(tenantId: string, playId: string, actionId: string, update: ActionUpdate, now = new Date()) {
    const db = this.db(tenantId);
    const stamp = now.toISOString();
    const result = await db.run(
      "UPDATE play_actions SET status = ?4, outcome = ?5, updated_at = ?6 WHERE tenant_id = ?1 AND play_id = ?2 AND id = ?3",
      playId,
      actionId,
      update.status,
      update.status === "done" ? update.outcome : null,
      stamp,
    );
    if (result.meta.changes === 0) return null;
    // A play is done once something on it was sent, and open again if every send is undone. A skip stays a skip.
    await db.run(
      `UPDATE plays SET updated_at = ?3,
         status = CASE WHEN status = 'skipped' THEN status
                       WHEN EXISTS (SELECT 1 FROM play_actions a WHERE a.tenant_id = ?1 AND a.play_id = ?2 AND a.status = 'done') THEN 'done'
                       ELSE 'open' END
       WHERE tenant_id = ?1 AND id = ?2`,
      playId,
      stamp,
    );
    return this.getPlay(tenantId, playId);
  }

  async listOccasions(tenantId: string, filter: { from: string; withinDays: number }) {
    const rows = await this.db(tenantId).all<OccasionRow>(
      "SELECT * FROM occasions WHERE tenant_id = ?1 AND next_date >= ?2 AND next_date <= ?3 ORDER BY next_date",
      filter.from,
      addDays(filter.from, filter.withinDays),
    );
    return rows.map((r) => ({
      ...r,
      topics: fromJson<string[]>(r.topics),
      asset_ids: fromJson<string[]>(r.asset_ids),
      audience_member_ids: fromJson<string[]>(r.audience_member_ids),
    }));
  }
}

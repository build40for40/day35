import type { ActionUpdate, NewNote, NewRun, Note, Occasion, Play, PlayAction, PlayUpdate } from "./schema.ts";
import { daysBetween, londonDate } from "./time.ts";

/**
 * Everything the Plays layer needs from storage. The in-memory version below runs on fake data today;
 * a D1 version behind the same interface replaces it once the `day35` database and its tables exist
 * (see "Tables" in docs/plays.md).
 */
export interface PlayStore {
  listPlays(tenantId: string, filter: { runDate?: string; assetId?: string }): Promise<Play[]>;
  getPlay(tenantId: string, id: string): Promise<Play | null>;
  /** Saves a morning run. Rerunning the same day replaces that day's plays nobody has touched yet. */
  saveRun(tenantId: string, run: NewRun, now?: Date): Promise<Play[]>;
  updatePlay(tenantId: string, id: string, update: PlayUpdate, now?: Date): Promise<Play | null>;
  updateAction(tenantId: string, playId: string, actionId: string, update: ActionUpdate, now?: Date): Promise<Play | null>;
  /** Occasions whose next date falls within the next `withinDays` days of `from`. */
  listOccasions(tenantId: string, filter: { from: string; withinDays: number }): Promise<Occasion[]>;
  /** What the host told the brain, newest first. */
  listNotes(tenantId: string): Promise<Note[]>;
  addNote(tenantId: string, note: NewNote, now?: Date): Promise<Note>;
  /** Forgets a note. False when there was no such note. */
  deleteNote(tenantId: string, id: string): Promise<boolean>;
}

/** Whether a play used this asset, as the one it sweats or as one a remix is made from. */
export const usesAsset = (play: Pick<Play, "asset" | "made_from">, assetId: string) =>
  play.asset?.id === assetId || play.made_from.some((a) => a.id === assetId);

const untouched = (play: Play) => play.status === "open" && play.actions.every((a) => a.status === "open");

export class MemoryPlayStore implements PlayStore {
  private plays = new Map<string, Play>();
  private occasions = new Map<string, Occasion>();
  private notes = new Map<string, Note>();

  constructor(seed?: { plays?: Play[]; occasions?: Occasion[] }) {
    for (const play of seed?.plays ?? []) this.plays.set(play.id, play);
    for (const occasion of seed?.occasions ?? []) this.occasions.set(occasion.id, occasion);
  }

  async listPlays(tenantId: string, filter: { runDate?: string; assetId?: string }) {
    return [...this.plays.values()]
      .filter((p) => p.tenant_id === tenantId)
      .filter((p) => !filter.runDate || p.run_date === filter.runDate)
      .filter((p) => !filter.assetId || usesAsset(p, filter.assetId))
      .sort((a, b) => b.run_date.localeCompare(a.run_date) || a.rank - b.rank)
      .map((p) => structuredClone(p));
  }

  async getPlay(tenantId: string, id: string) {
    const play = this.plays.get(id);
    return play && play.tenant_id === tenantId ? structuredClone(play) : null;
  }

  async saveRun(tenantId: string, run: NewRun, now = new Date()) {
    const runDate = run.run_date ?? londonDate(now);
    const stamp = now.toISOString();

    const sameDay = [...this.plays.values()].filter((p) => p.tenant_id === tenantId && p.run_date === runDate);
    for (const play of sameDay) if (untouched(play)) this.plays.delete(play.id);
    const firstRank = sameDay.filter((p) => !untouched(p)).length + 1;

    const saved = run.plays.map((input, i): Play => {
      const ids = input.actions.map(() => crypto.randomUUID());
      const actions: PlayAction[] = input.actions.map((action, a) => ({
        ...action,
        id: ids[a]!,
        follows: action.follows === null ? null : ids[action.follows]!,
        status: "open",
        outcome: null,
        link: null,
        updated_at: stamp,
      }));
      return {
        ...input,
        id: crypto.randomUUID(),
        tenant_id: tenantId,
        run_date: runDate,
        rank: firstRank + i,
        status: "open",
        skip_reason: null,
        skip_note: null,
        actions,
        created_at: stamp,
        updated_at: stamp,
      };
    });
    for (const play of saved) this.plays.set(play.id, play);
    return structuredClone(saved);
  }

  async updatePlay(tenantId: string, id: string, update: PlayUpdate, now = new Date()) {
    const play = this.plays.get(id);
    if (!play || play.tenant_id !== tenantId) return null;
    play.status = update.status;
    play.skip_reason = update.status === "skipped" ? update.reason : null;
    play.skip_note = update.status === "skipped" ? update.note : null;
    play.updated_at = now.toISOString();
    return structuredClone(play);
  }

  async updateAction(tenantId: string, playId: string, actionId: string, update: ActionUpdate, now = new Date()) {
    const play = this.plays.get(playId);
    const action = play?.tenant_id === tenantId ? play.actions.find((a) => a.id === actionId) : undefined;
    if (!play || !action) return null;
    action.status = update.status;
    action.outcome = update.status === "done" ? update.outcome : null;
    if (update.link !== undefined) action.link = update.link;
    action.updated_at = play.updated_at = now.toISOString();
    // A play is done once something on it was sent, and open again if every send is undone.
    if (play.status !== "skipped") play.status = play.actions.some((a) => a.status === "done") ? "done" : "open";
    return structuredClone(play);
  }

  async listOccasions(tenantId: string, filter: { from: string; withinDays: number }) {
    return [...this.occasions.values()]
      .filter((m) => m.tenant_id === tenantId)
      .filter((m) => {
        const days = daysBetween(filter.from, m.next_date);
        return days >= 0 && days <= filter.withinDays;
      })
      .sort((a, b) => a.next_date.localeCompare(b.next_date))
      .map((m) => structuredClone(m));
  }

  async listNotes(tenantId: string) {
    return [...this.notes.values()]
      .filter((n) => n.tenant_id === tenantId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((n) => structuredClone(n));
  }

  async addNote(tenantId: string, input: NewNote, now = new Date()) {
    const note: Note = { ...input, id: crypto.randomUUID(), tenant_id: tenantId, created_at: now.toISOString() };
    this.notes.set(note.id, note);
    return structuredClone(note);
  }

  async deleteNote(tenantId: string, id: string) {
    if (this.notes.get(id)?.tenant_id !== tenantId) return false;
    return this.notes.delete(id);
  }
}

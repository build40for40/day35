import type { Judge, MatchScores } from "@day35/enrich";
import { toJson, type TenantDb } from "../db/index.ts";
import type { PipelineServices, Summarise } from "./services.ts";
import type { VectorMetadata, VectorRecord, VectorStore } from "./vectors.ts";

/** Ids are unique across namespaces, as in Vectorize. */
export class MemoryVectorStore implements VectorStore {
  readonly vectors = new Map<string, VectorRecord & { namespace: string }>();
  readonly deleted: string[] = [];

  async upsert(namespace: string, vectors: VectorRecord[]): Promise<void> {
    for (const v of vectors) this.vectors.set(v.id, { ...v, namespace });
  }

  async deleteByIds(ids: string[]): Promise<void> {
    this.deleted.push(...ids);
    for (const id of ids) this.vectors.delete(id);
  }

  ids(namespace: string): string[] {
    return [...this.vectors.values()].filter((v) => v.namespace === namespace).map((v) => v.id).sort();
  }

  metadata(id: string): VectorMetadata | undefined {
    return this.vectors.get(id)?.metadata;
  }
}

interface MatchState {
  title: string;
  platform: string;
}

export interface FakeJudgeOptions {
  match?: (first: MatchState, second: MatchState) => MatchScores;
  topics?: (passage: string, topicId: string) => number;
}

export interface FakeJudge extends Judge {
  matchCalls: number;
  topicCalls: number;
}

/** Answers TypeSafe's match and chunk topic questions from plain functions. */
export function fakeJudge(options: FakeJudgeOptions = {}): FakeJudge {
  const match = options.match ?? (() => ({ same_content: 0.05, same_guest: 0.5, clip_of: 0.05 }));
  const topics = options.topics ?? (() => 0.1);
  const judge = {
    matchCalls: 0,
    topicCalls: 0,
    async systemOne({ state, questions }: { state: Record<string, unknown>; questions: Record<string, unknown> }) {
      let scores: Record<string, number>;
      if ("passage" in state) {
        judge.topicCalls++;
        scores = Object.fromEntries(Object.keys(questions).map((id) => [id, topics(state.passage as string, id)]));
      } else {
        judge.matchCalls++;
        scores = { ...match(state.first as MatchState, state.second as MatchState) };
      }
      return { answers: Object.fromEntries(Object.entries(scores).map(([k, noul]) => [k, { noul }])) };
    },
  };
  return judge as unknown as FakeJudge;
}

export interface FakeServices extends PipelineServices {
  vectors: MemoryVectorStore;
  logs: { event: string; fields: Record<string, unknown> }[];
  summariseCalls: { ordinals: number[] }[];
  embedCalls: string[][];
}

/** Every service on, unless a test turns one off with `null`, as a missing key would. */
export function fakeServices(
  overrides: { judge?: Judge | null; summarise?: Summarise | null; embed?: PipelineServices["embed"] } = {},
): FakeServices {
  const services: FakeServices = {
    vectors: new MemoryVectorStore(),
    logs: [],
    summariseCalls: [],
    embedCalls: [],
    log: (event, fields = {}) => services.logs.push({ event, fields }),
    judge: overrides.judge === undefined ? fakeJudge() : overrides.judge,
    summarise:
      overrides.summarise === undefined
        ? async (_work, chunks) => {
            services.summariseCalls.push({ ordinals: chunks.map((c) => c.ordinal) });
            return new Map(chunks.map((c) => [c.ordinal, `Generated summary ${c.ordinal}.`]));
          }
        : overrides.summarise,
    embed:
      overrides.embed === undefined
        ? async (texts) => {
            services.embedCalls.push(texts);
            return texts.map((t) => [t.length, 1, 0]);
          }
        : overrides.embed,
  };
  return services;
}

export const PHRASES = [
  "So the first fund was tiny, and nobody returned our calls for a year.",
  "We met every founder in the building and most of them were building the same app.",
  "The trick was to write the memo before the first meeting, not after it.",
  "Honestly the best deals looked boring on paper, like a spreadsheet for plumbers.",
  "Then a pet food startup raised three rounds in a single summer.",
  "I still think about the one we passed on because the deck had a typo.",
];

/** Plain paragraphs with no timestamps or speaker labels. */
export function plainText(paragraphs: number): string {
  return Array.from({ length: paragraphs }, (_, p) => [0, 1, 2, 3, 4].map((k) => PHRASES[(p + k) % PHRASES.length]).join(" ")).join(
    "\n\n",
  );
}

/** A transcript with a timestamp and a speaker on every turn, one turn every 30 seconds. */
export function timedTranscript(turns: number): string {
  const clock = (s: number) => [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, "0")).join(":");
  return Array.from({ length: turns }, (_, i) => {
    const said = [0, 1, 2].map((k) => PHRASES[(i + k) % PHRASES.length]).join(" ");
    return `[${clock(i * 30)}] ${i % 2 ? "Fake Guest" : "Host Person"}: ${said}`;
  }).join("\n\n");
}

export interface FakeAsset {
  id: string;
  title?: string;
  kind?: string;
  show?: string | null;
  episode_number?: number | null;
  language?: string;
  platform?: string;
  published_at?: string;
  parent_id?: string | null;
  text?: string | null;
  guest?: string | null;
  timeliness?: string;
  views?: number | null;
  work_id?: string | null;
}

export async function insertAsset(db: TenantDb, asset: FakeAsset): Promise<void> {
  const a = {
    title: "A fake episode",
    kind: "episode",
    show: "test_show",
    episode_number: 1,
    language: "en",
    platform: "youtube",
    published_at: "2026-12-01T00:00:00Z",
    parent_id: null,
    text: null,
    guest: "Fake Guest",
    timeliness: "evergreen",
    views: null,
    work_id: null,
    ...asset,
  };
  await db.run(
    `INSERT INTO assets (tenant_id, id, title, kind, show, episode_number, language, platform, url, published_at, parent_id, text, guest,
       timeliness, tagged_by, tag_confidence, views, work_id, contract_version)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 'agent', 0.9, ?15, ?16, '0.4')
     ON CONFLICT (tenant_id, id) DO UPDATE SET title = excluded.title, text = excluded.text, guest = excluded.guest, views = excluded.views`,
    a.id,
    a.title,
    a.kind,
    a.show,
    a.episode_number,
    a.language,
    a.platform,
    `https://example.com/${a.id}`,
    a.published_at,
    a.parent_id,
    a.text,
    a.guest,
    a.timeliness,
    a.views,
    a.work_id,
  );
}

export async function insertMoment(
  db: TenantDb,
  assetId: string,
  ordinal: number,
  moment: { start_ms: number; end_ms: number; summary: string; topics: [string, number][] },
): Promise<string> {
  const id = `${assetId}#${ordinal}`;
  await db.batch([
    db.prepare(
      "INSERT INTO asset_moments (tenant_id, id, asset_id, ordinal, start_ms, end_ms, summary, clip_worthy) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)",
      id,
      assetId,
      ordinal,
      moment.start_ms,
      moment.end_ms,
      moment.summary,
    ),
    ...moment.topics.map(([topic, confidence]) =>
      db.prepare("INSERT INTO moment_topics (tenant_id, moment_id, topic_id, confidence) VALUES (?1, ?2, ?3, ?4)", id, topic, confidence),
    ),
  ]);
  return id;
}

export async function insertMention(db: TenantDb, assetId: string, name: string, role: "guest" | "mentioned" = "mentioned"): Promise<void> {
  await db.run("INSERT INTO asset_mentions (tenant_id, asset_id, name, type, role) VALUES (?1, ?2, ?3, 'person', ?4)", assetId, name, role);
}

export interface FakeMember {
  id: string;
  name?: string | null;
  linkedin_url?: string | null;
  segment?: string;
  role?: string | null;
  organisation?: string | null;
  languages?: string[];
  relationship_to_tenant?: string[];
  owned_channels?: { type: string; name: string; audience_size: number | null }[];
  segment_fields?: Record<string, unknown>;
  topics?: string[];
}

export async function insertMember(db: TenantDb, member: FakeMember): Promise<void> {
  const m = {
    name: null,
    linkedin_url: null,
    segment: "founder",
    role: null,
    organisation: null,
    languages: ["en"],
    relationship_to_tenant: ["none"],
    owned_channels: [],
    segment_fields: {},
    topics: [],
    ...member,
  };
  await db.batch([
    db.prepare(
      `INSERT INTO audience_members (tenant_id, id, name, linkedin_url, segment, role, organisation, consent, languages, relationship_to_tenant,
         owned_channels, segment_fields, contract_version)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'opted_in', ?8, ?9, ?10, ?11, '0.4')
       ON CONFLICT (tenant_id, id) DO UPDATE SET name = excluded.name, role = excluded.role, organisation = excluded.organisation`,
      m.id,
      m.name,
      m.linkedin_url,
      m.segment,
      m.role,
      m.organisation,
      toJson(m.languages),
      toJson(m.relationship_to_tenant),
      toJson(m.owned_channels),
      toJson(m.segment_fields),
    ),
    ...m.topics.map((t) =>
      db.prepare(
        "INSERT INTO audience_topics (tenant_id, audience_member_id, topic_id, source) VALUES (?1, ?2, ?3, 'declared') ON CONFLICT DO NOTHING",
        m.id,
        t,
      ),
    ),
  ]);
}

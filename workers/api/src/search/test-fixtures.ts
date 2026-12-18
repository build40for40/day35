import type { TenantDb } from "../db/index.ts";
import type { SearchServices } from "./deps.ts";
import { MemoryVectorIndex } from "./memory-vectors.ts";
import { chunkVectorId, memberVectorId } from "./vectors.ts";

/**
 * Fake embeddings: one dimension per concept, counting the concept's words in English and French.
 * Text with none of these words embeds to zero, so proper nouns are only found by keyword.
 */
const CONCEPTS: string[][] = [
  ["fundraising", "raise", "raising", "raised", "round", "investors", "money", "funding", "levée", "fonds", "capital"],
  ["deeptech", "research", "lab", "science", "quantum", "physics", "recherche", "chercheurs"],
  ["climate", "carbon", "energy", "climat", "énergie"],
  ["hiring", "talent", "recruiting", "recrutement"],
];

export function fakeEmbedding(text: string): number[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return CONCEPTS.map((concept) => words.filter((w) => concept.includes(w)).length);
}

export interface FakeServices extends SearchServices {
  vectors: MemoryVectorIndex;
  embedCalls: { texts: string[]; inputType: "query" | "document" }[];
  rerankCalls: { query: string; documents: string[]; topK: number }[];
}

/** Rerank keeps the order it's given unless a test passes its own scorer. */
export function fakeServices(score?: (query: string, document: string, index: number) => number): FakeServices {
  const services: FakeServices = {
    vectors: new MemoryVectorIndex(),
    embedCalls: [],
    rerankCalls: [],
    now: () => new Date("2026-12-18T09:00:00Z"),
    async embed(texts, inputType) {
      services.embedCalls.push({ texts, inputType });
      return texts.map(fakeEmbedding);
    },
    async rerank(query, documents, topK) {
      services.rerankCalls.push({ query, documents, topK });
      return documents
        .map((d, index) => ({ index, score: score ? score(query, d, index) : 1 - index / documents.length }))
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);
    },
  };
  return services;
}

export interface FakeChunk {
  id: string;
  text: string;
  kind?: "header" | "passage";
  summary?: string;
  topics?: [topic: string, score: number][];
  start_ms?: number;
  end_ms?: number;
  position?: number;
}

export interface FakeWork {
  id: string;
  title: string;
  show?: string;
  kind?: string;
  language?: "en" | "fr" | "other";
  published_at?: string;
  timeliness?: "evergreen" | "timely" | "unknown";
  platforms?: string[];
  topics?: string[];
  audience_segments?: string[];
  guest?: string;
  keywords?: string[];
  chunks: FakeChunk[];
}

/** A work with one asset per platform, its chunks, their topics, and a vector for each chunk. */
export async function seedWork(db: TenantDb, vectors: MemoryVectorIndex, work: FakeWork): Promise<void> {
  const show = work.show ?? "test_show";
  const kind = work.kind ?? "episode";
  const language = work.language ?? "en";
  const publishedAt = work.published_at ?? "2026-06-01T09:00:00Z";
  const timeliness = work.timeliness ?? "evergreen";
  const platforms = work.platforms ?? ["youtube"];

  await db.batch([
    db.prepare(
      "INSERT INTO works (tenant_id, id, kind, show, title, language) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      work.id,
      kind,
      show,
      work.title,
      language,
    ),
    ...platforms.flatMap((platform) => {
      const assetId = `${work.id}-${platform}`;
      return [
        db.prepare(
          `INSERT INTO assets (tenant_id, id, work_id, title, kind, show, language, platform, url, published_at, guest,
             timeliness, tagged_by, tag_confidence, keywords, audience_segments, contract_version)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'agent', 0.9, ?13, ?14, '0.3')`,
          assetId,
          work.id,
          work.title,
          kind,
          show,
          language,
          platform,
          `https://example.com/${platform}/${work.id}`,
          publishedAt,
          work.guest ?? null,
          timeliness,
          JSON.stringify(work.keywords ?? []),
          JSON.stringify(work.audience_segments ?? []),
        ),
        ...(work.topics ?? []).map((topic) =>
          db.prepare("INSERT INTO asset_topics (tenant_id, asset_id, topic_id) VALUES (?1, ?2, ?3)", assetId, topic),
        ),
      ];
    }),
    ...work.chunks.flatMap((chunk, ordinal) => [
      db.prepare(
        `INSERT INTO chunks (tenant_id, id, work_id, ordinal, kind, text, char_start, char_end, position, timing,
           start_ms, end_ms, summary, summary_source)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`,
        chunk.id,
        work.id,
        ordinal,
        chunk.kind ?? "passage",
        chunk.text,
        ordinal * 1000,
        ordinal * 1000 + chunk.text.length,
        chunk.position ?? 0.5,
        chunk.start_ms === undefined ? "none" : "exact",
        chunk.start_ms ?? null,
        chunk.end_ms ?? null,
        chunk.summary ?? null,
        chunk.summary ? "generated" : null,
      ),
      ...(chunk.topics ?? []).map(([topic, score]) =>
        db.prepare(
          "INSERT INTO chunk_topics (tenant_id, chunk_id, topic_id, score, source) VALUES (?1, ?2, ?3, ?4, 'typesafe')",
          chunk.id,
          topic,
          score,
        ),
      ),
    ]),
  ]);

  vectors.upsert(
    work.chunks.map((chunk) => {
      const metadata: Record<string, string | number> = {
        type: "chunk",
        show,
        kind,
        language,
        timeliness,
        published_at: Date.parse(publishedAt) / 1000,
      };
      const top = [...(chunk.topics ?? [])].sort((a, b) => b[1] - a[1])[0];
      if (top) metadata.topic = top[0];
      return {
        id: chunkVectorId(chunk.id),
        namespace: db.tenantId,
        values: fakeEmbedding(`${chunk.summary ?? ""}\n${chunk.text}`),
        metadata,
      };
    }),
  );
}

export interface FakeMember {
  id: string;
  name: string;
  segment: string;
  role?: string;
  organisation?: string;
  languages?: string[];
  relationships?: string[];
  owned_channels?: { type: string; name: string; audience_size: number | null }[];
  last_contacted_at?: string;
  consent?: string;
  topics?: [topic: string, weight: number][];
  card?: string;
}

/** An audience member, their topics, and a vector for their card when it has one. */
export async function seedMember(db: TenantDb, vectors: MemoryVectorIndex, member: FakeMember): Promise<void> {
  const channels = member.owned_channels ?? [];
  const vectorId = await memberVectorId(db.tenantId, member.id);
  await db.batch([
    db.prepare(
      `INSERT INTO audience_members (tenant_id, id, name, segment, role, organisation, last_contacted_at, can_amplify,
         consent, languages, relationship_to_tenant, owned_channels, card_text, vector_id, contract_version)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, '0.3')`,
      member.id,
      member.name,
      member.segment,
      member.role ?? null,
      member.organisation ?? null,
      member.last_contacted_at ?? null,
      channels.length > 0,
      member.consent ?? "opted_in",
      JSON.stringify(member.languages ?? []),
      JSON.stringify(member.relationships ?? ["none"]),
      JSON.stringify(channels),
      member.card ?? null,
      member.card ? vectorId : null,
    ),
    ...(member.topics ?? []).map(([topic, weight]) =>
      db.prepare(
        "INSERT INTO audience_topics (tenant_id, audience_member_id, topic_id, source, weight) VALUES (?1, ?2, ?3, 'declared', ?4)",
        member.id,
        topic,
        weight,
      ),
    ),
  ]);
  if (member.card) {
    vectors.upsert([
      { id: vectorId, namespace: db.tenantId, values: fakeEmbedding(member.card), metadata: { type: "member" } },
    ]);
  }
}

export async function mention(
  db: TenantDb,
  assetId: string,
  name: string,
  role: "guest" | "mentioned",
  memberId: string | null,
  type: "person" | "company" = "person",
): Promise<void> {
  await db.run(
    "INSERT INTO asset_mentions (tenant_id, asset_id, name, type, role, audience_member_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    assetId,
    name,
    type,
    role,
    memberId,
  );
}

/** Row shapes as D1 returns them: booleans are 0 or 1, and JSON columns are strings until `fromJson`. */

export type Flag = 0 | 1;
type Json<_T> = string;

export interface TenantRow {
  id: string;
  name: string;
  created_at: string;
}

export interface ApiKeyRow {
  id: string;
  tenant_id: string;
  name: string;
  key_hash: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface InviteRow {
  id: string;
  tenant_id: string;
  token_hash: string;
  label: string | null;
  created_by: string;
  inviter_name: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  used_by: string | null;
  revoked_at: string | null;
}

export interface TopicRow {
  tenant_id: string;
  id: string;
  label_en: string;
  label_fr: string;
  belongs: string;
  not_belongs: string | null;
  status: "active" | "suggested";
  created_at: string;
}

export interface ShowRow {
  tenant_id: string;
  id: string;
  label: string;
  language: string;
}

export interface RelationshipRow {
  tenant_id: string;
  id: string;
  label: string;
}

export interface WorkRow {
  tenant_id: string;
  id: string;
  kind: string;
  show: string | null;
  episode_number: number | null;
  title: string;
  language: string;
  text_hash: string | null;
  parent_work_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkMatchRow {
  tenant_id: string;
  asset_id: string;
  candidate_asset_id: string;
  same_content: number;
  same_guest: number;
  clip_of: number;
  decision: "linked" | "review" | "separate";
  decided_by: "code" | "human";
  created_at: string;
}

export interface MetricColumns {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  link_clicks: number | null;
  watch_time_sec: number | null;
  avg_completion: number | null;
  new_followers: number | null;
  email_open_rate: number | null;
  email_click_rate: number | null;
}

export interface AssetRow extends MetricColumns {
  tenant_id: string;
  id: string;
  work_id: string | null;
  title: string;
  kind: string;
  show: string | null;
  episode_number: number | null;
  language: string;
  platform: string;
  url: string;
  published_at: string;
  parent_id: string | null;
  text: string | null;
  guest: string | null;
  timeliness: string;
  tagged_by: "human" | "agent";
  tag_confidence: number;
  needs_review: Flag;
  metrics_updated_at: string | null;
  rank_percentile: number | null;
  top_decile: Flag | null;
  keywords: Json<string[]>;
  topic_suggestions: Json<string[]>;
  missing_derivatives: Json<string[]>;
  audience_segments: Json<string[]>;
  contract_version: string;
  created_at: string;
  updated_at: string;
}

export interface AssetTopicRow {
  tenant_id: string;
  asset_id: string;
  topic_id: string;
}

export interface AssetMomentRow {
  tenant_id: string;
  id: string;
  asset_id: string;
  ordinal: number;
  start_ms: number;
  end_ms: number;
  summary: string;
  clip_worthy: Flag;
}

export interface MomentTopicRow {
  tenant_id: string;
  moment_id: string;
  topic_id: string;
  confidence: number;
}

export interface AssetMentionRow {
  tenant_id: string;
  asset_id: string;
  name: string;
  type: "person" | "company";
  role: "guest" | "mentioned";
  audience_member_id: string | null;
}

export interface MetricSnapshotRow extends MetricColumns {
  tenant_id: string;
  asset_id: string;
  captured_at: string;
}

export interface ChunkRow {
  seq: number;
  tenant_id: string;
  id: string;
  work_id: string;
  ordinal: number;
  kind: "header" | "passage";
  text: string;
  char_start: number;
  char_end: number;
  position: number;
  timing: "exact" | "none";
  start_ms: number | null;
  end_ms: number | null;
  speakers: Json<string[]>;
  moment_id: string | null;
  summary: string | null;
  summary_source: "moment" | "generated" | null;
  embedded_at: string | null;
}

export interface ChunkTopicRow {
  tenant_id: string;
  chunk_id: string;
  topic_id: string;
  score: number;
  source: "moment" | "typesafe";
}

export interface OwnedChannel {
  type: string;
  name: string;
  audience_size: number | null;
}

export interface AudienceMemberRow {
  seq: number;
  tenant_id: string;
  id: string;
  name: string | null;
  linkedin_url: string | null;
  segment: string;
  status: string | null;
  role: string | null;
  organisation: string | null;
  city: string | null;
  country: string | null;
  preferred_channel: string | null;
  last_contacted_at: string | null;
  can_amplify: Flag;
  consent: string;
  languages: Json<string[]>;
  relationship_to_tenant: Json<string[]>;
  owned_channels: Json<OwnedChannel[]>;
  segment_fields: Json<Record<string, unknown>>;
  card_text: string | null;
  card_embedded_at: string | null;
  vector_id: string | null;
  contract_version: string;
  created_at: string;
  updated_at: string;
}

export interface AudienceTopicRow {
  tenant_id: string;
  audience_member_id: string;
  topic_id: string;
  source: "declared" | "inferred";
  weight: number;
}

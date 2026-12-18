// Obviously fake records. Never put real people or real audience data in this repo, which is public.
import { CONTRACT_VERSION } from "../src/index.ts";

export function asset(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    contract_version: CONTRACT_VERSION,
    record_type: "asset",
    id: "yt:fake-episode-1",
    title: "Fake episode with Example Guest",
    kind: "episode",
    show: "example_show",
    episode_number: 1,
    language: "en",
    platform: "youtube",
    url: "https://example.com/watch/fake-episode-1",
    published_at: "2026-12-17T07:00:00Z",
    parent_id: null,
    text: null,
    moments: [],
    guest: "Example Guest",
    people_mentioned: [],
    companies_mentioned: ["Example Co"],
    topics: ["example_topic"],
    topic_suggestions: [],
    keywords: ["example"],
    timeliness: "evergreen",
    missing_derivatives: ["short"],
    audience_segments: ["lp", "founder"],
    tagged_by: "agent",
    tag_confidence: 0.9,
    needs_review: false,
    views: 1000,
    likes: null,
    comments: null,
    shares: null,
    saves: null,
    link_clicks: null,
    watch_time_sec: 36000,
    avg_completion: 0.42,
    new_followers: null,
    email_open_rate: null,
    email_click_rate: null,
    metrics_updated_at: "2026-12-18T09:00:00Z",
    rank_percentile: null,
    top_decile: null,
    metric_snapshots: [],
    ...overrides,
  };
}

export function lp(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    contract_version: CONTRACT_VERSION,
    record_type: "audience_member",
    id: "crm:fake-lp-1",
    name: null,
    linkedin_url: null,
    segment: "lp",
    status: "current",
    role: null,
    organisation: null,
    city: "Paris",
    country: "FR",
    languages: ["fr", "en"],
    topics: ["example_topic"],
    preferred_channel: "email",
    relationship_to_tenant: ["lp"],
    last_contacted_at: null,
    can_amplify: false,
    owned_channels: [],
    consent: "opted_in",
    lp_type: "angel",
    sectors: null,
    other_fund_commitments: null,
    overlapping_investments: null,
    board_roles: null,
    ...overrides,
  };
}

export function partner(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const { lp_type: _type, other_fund_commitments: _funds, overlapping_investments: _overlap, board_roles: _boards, ...common } = lp();
  return {
    ...common,
    id: "crm:fake-partner-1",
    segment: "partner",
    status: null,
    partner_type: "team_partner",
    stage_focus: ["pre_seed", "seed"],
    ticket_min: 250000,
    ticket_max: 2000000,
    geography_focus: ["FR", "US"],
    sectors: null,
    open_to_co_invest: null,
    media_activity: null,
    ...overrides,
  };
}

export const jsonl = (...records: Record<string, unknown>[]) => records.map((record) => JSON.stringify(record)).join("\n");

import { matchQuestions, NO, YES } from "./questions.ts";
import type { Judge } from "./typesafe.ts";

export const CANDIDATE_WINDOW_DAYS = 14;
export const STATE_TEXT_CHARS = 1000;

const DAY_MS = 86_400_000;

const FAMILIES: Record<string, string> = {
  episode: "audio_video",
  short: "audio_video",
  highlight_video: "audio_video",
  carousel: "text",
  pdf: "text",
  email_digest: "text",
  post: "text",
  other: "other",
};

const CLIP_KINDS = new Set(["short", "highlight_video"]);

export interface MatchAsset {
  id: string;
  kind: string;
  platform: string;
  title: string;
  published_at: string;
  show: string | null;
  episode_number: number | null;
  guest: string | null;
  text: string | null;
}

export interface MatchScores {
  same_content: number;
  same_guest: number;
  clip_of: number;
}

export type Decision = "linked" | "review" | "separate";

export interface MatchDecision {
  decision: Decision;
  clip: boolean;
}

export function kindFamily(kind: string): string {
  return FAMILIES[kind] ?? "other";
}

export function matchCandidates<T extends MatchAsset>(asset: MatchAsset, others: readonly T[]): T[] {
  const family = kindFamily(asset.kind);
  const published = Date.parse(asset.published_at);
  return others.filter((other) => {
    if (other.id === asset.id || kindFamily(other.kind) !== family) return false;
    const days = Math.abs(Date.parse(other.published_at) - published) / DAY_MS;
    if (days <= CANDIDATE_WINDOW_DAYS) return true;
    return (
      asset.show !== null &&
      asset.episode_number !== null &&
      other.show === asset.show &&
      other.episode_number === asset.episode_number
    );
  });
}

export async function judgeMatch(judge: Judge, first: MatchAsset, second: MatchAsset): Promise<MatchScores> {
  const { answers } = await judge.systemOne({
    state: { first: matchState(first), second: matchState(second) },
    questions: matchQuestions,
  });
  return {
    same_content: answers.same_content.noul,
    same_guest: answers.same_guest.noul,
    clip_of: answers.clip_of.noul,
  };
}

export function matchState(asset: MatchAsset) {
  return {
    title: asset.title,
    platform: asset.platform,
    published_at: asset.published_at.slice(0, 10),
    guest: asset.guest,
    text: asset.text === null ? null : asset.text.slice(0, STATE_TEXT_CHARS),
  };
}

export function decideMatch(scores: MatchScores): MatchDecision {
  if (scores.clip_of >= YES) return { decision: "separate", clip: true };
  if (scores.same_content >= YES) {
    return { decision: scores.same_guest < NO ? "review" : "linked", clip: false };
  }
  if (scores.same_content >= NO) {
    return { decision: scores.same_guest < NO ? "separate" : "review", clip: false };
  }
  return { decision: "separate", clip: false };
}

export function clipOrder<T extends MatchAsset>(first: T, second: T): { parent: T; clip: T } {
  const firstIsClip = CLIP_KINDS.has(first.kind);
  const secondIsClip = CLIP_KINDS.has(second.kind);
  if (firstIsClip !== secondIsClip) {
    return firstIsClip ? { parent: second, clip: first } : { parent: first, clip: second };
  }
  return (first.text?.length ?? 0) <= (second.text?.length ?? 0)
    ? { parent: second, clip: first }
    : { parent: first, clip: second };
}

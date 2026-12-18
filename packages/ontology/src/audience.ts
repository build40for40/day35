import { z } from "zod";
import {
  CONTRACT_VERSION,
  channelType,
  consent,
  couldBe,
  currentOrPotential,
  engagement,
  founderStage,
  fundingStage,
  industrySeniority,
  lpType,
  openToRoles,
  partnerType,
  preferredChannel,
  slug,
  startupInterest,
  talentSeniority,
  technicalBackground,
} from "./enums.ts";

const count = z.number().int().min(0);
const text = z.string().min(1);
const texts = z.array(text);

// Fields every audience member has, whatever their segment.
const common = {
  contract_version: z.literal(CONTRACT_VERSION),
  record_type: z.literal("audience_member"),
  id: text,
  name: text.nullable(),
  linkedin_url: z.url().nullable(),
  /** Narrows `segment`. Null, or a value from the tenant's sub-segment list whose parent is this member's segment. */
  sub_segment: slug.nullable(),
  role: text.nullable(),
  organisation: text.nullable(),
  city: text.nullable(),
  country: z.string().regex(/^[A-Z]{2}$/, "must be an ISO 3166-1 alpha-2 code such as FR").nullable(),
  languages: z.array(z.string().regex(/^[a-z]{2}$/, "must be an ISO 639-1 code such as fr")),
  topics: texts,
  preferred_channel: preferredChannel.nullable(),
  relationship_to_tenant: z.array(slug).min(1),
  last_contacted_at: z.iso.datetime().nullable(),
  can_amplify: z.boolean(),
  owned_channels: z.array(z.strictObject({ type: channelType, name: text, audience_size: count.nullable() })),
  consent,
};

const noStatus = z.null();

const lp = z.strictObject({
  ...common,
  segment: z.literal("lp"),
  status: currentOrPotential,
  lp_type: lpType.nullable(),
  sectors: texts.nullable(),
  other_fund_commitments: texts.nullable(),
  overlapping_investments: texts.nullable(),
  board_roles: texts.nullable(),
});

const founder = z.strictObject({
  ...common,
  segment: z.literal("founder"),
  status: currentOrPotential,
  company: text.nullable(),
  company_sector: text.nullable(),
  stage: founderStage.nullable(),
  raising: z.boolean().nullable(),
  technical_background: z.array(technicalBackground).nullable(),
  prior_exits: count.nullable(),
  in_portfolio: z.boolean().nullable(),
  us_expansion_planned: z.boolean().nullable(),
});

const talent = z.strictObject({
  ...common,
  segment: z.literal("talent"),
  status: currentOrPotential,
  skill_area: text.nullable(),
  seniority: talentSeniority.nullable(),
  current_employer: text.nullable(),
  open_to_roles: openToRoles.nullable(),
  source: text.nullable(),
});

const partner = z.strictObject({
  ...common,
  segment: z.literal("partner"),
  status: noStatus,
  partner_type: partnerType,
  stage_focus: z.array(fundingStage).nullable(),
  ticket_min: count.nullable(),
  ticket_max: count.nullable(),
  geography_focus: texts.nullable(),
  sectors: texts.nullable(),
  open_to_co_invest: z.boolean().nullable(),
  media_activity: texts.nullable(),
});

const journalistPr = z.strictObject({
  ...common,
  segment: z.literal("journalist_pr"),
  status: noStatus,
  outlet: text.nullable(),
  beat: texts.nullable(),
  outlet_reach: count.nullable(),
  past_coverage: z.array(z.url()).nullable(),
  press_preferences: texts.nullable(),
});

const phd = z.strictObject({
  ...common,
  segment: z.literal("phd"),
  status: noStatus,
  field: text.nullable(),
  research_topic: text.nullable(),
  institution: text.nullable(),
  year_of_study: z.number().int().min(1).nullable(),
  startup_interest: startupInterest.nullable(),
});

const industryHead = z.strictObject({
  ...common,
  segment: z.literal("industry_head"),
  status: noStatus,
  company: text.nullable(),
  sector: text.nullable(),
  seniority: industrySeniority.nullable(),
  could_be: z.array(couldBe).nullable(),
});

const enthusiast = z.strictObject({
  ...common,
  segment: z.literal("enthusiast"),
  status: noStatus,
  industry: text.nullable(),
  topics_followed: texts.nullable(),
  found_us_via: text.nullable(),
  engagement: z.array(engagement).nullable(),
});

export const AudienceMemberSchema = z
  .discriminatedUnion("segment", [lp, founder, talent, partner, journalistPr, phd, industryHead, enthusiast])
  .superRefine((member, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });

    if (member.relationship_to_tenant.includes("none") && member.relationship_to_tenant.length > 1) {
      issue("relationship_to_tenant", '"none" cannot be combined with other values');
    }
    if (member.owned_channels.length > 0 && !member.can_amplify) {
      issue("can_amplify", "must be true when the person has owned_channels");
    }
    if (member.segment === "partner" && member.ticket_min !== null && member.ticket_max !== null && member.ticket_min > member.ticket_max) {
      issue("ticket_min", "cannot be above ticket_max");
    }
  });

export type AudienceMember = z.infer<typeof AudienceMemberSchema>;

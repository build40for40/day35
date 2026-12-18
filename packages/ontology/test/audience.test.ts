import { describe, expect, it } from "vitest";
import { validateRecord } from "../src/index.ts";
import { lp, partner } from "./fixtures.ts";

function messages(input: unknown): string[] {
  const result = validateRecord(input);
  return result.ok ? [] : result.issues.map((issue) => `${issue.path}: ${issue.message}`);
}

const base = (segment: string, extra: Record<string, unknown>) => {
  const { lp_type: _a, sectors: _b, other_fund_commitments: _c, overlapping_investments: _d, board_roles: _e, ...common } = lp() as Record<string, unknown>;
  return { ...common, segment, ...extra };
};

describe("audience members", () => {
  it("accepts a valid LP and a valid partner", () => {
    expect(validateRecord(lp()).ok).toBe(true);
    expect(validateRecord(partner()).ok).toBe(true);
  });

  it("requires current or potential for LPs, founders and talent", () => {
    expect(messages(lp({ status: null })).join()).toContain("status");
    expect(messages(lp({ status: "former" })).join()).toContain("status");
  });

  it("requires status null for segments that have none", () => {
    expect(messages(partner({ status: "current" })).join()).toContain("status");
    const journalist = base("journalist_pr", { status: null, outlet: null, beat: null, outlet_reach: null, past_ovni_coverage: null, press_preferences: null });
    expect(validateRecord(journalist).ok).toBe(true);
    expect(messages({ ...journalist, status: "current" }).join()).toContain("status");
  });

  it("requires a partner type", () => {
    expect(messages(partner({ partner_type: undefined })).join()).toContain("partner_type");
    expect(messages(partner({ partner_type: "friend" })).join()).toContain("partner_type");
  });

  it("rejects personal contact details and any other unlisted key", () => {
    for (const key of ["email", "phone", "home_address", "linkedin_url"]) {
      expect(messages(lp({ [key]: "x" })).join()).toContain(key);
    }
  });

  it("rejects fields from another segment", () => {
    expect(messages(lp({ partner_type: "ovni_partner" })).join()).toContain("partner_type");
  });

  it("uses ISO codes for languages and countries", () => {
    expect(messages(lp({ country: "France" })).join()).toContain("country");
    expect(messages(lp({ languages: ["French"] })).join()).toContain("languages");
  });

  it("keeps ticket sizes in order", () => {
    expect(messages(partner({ ticket_min: 5, ticket_max: 1 })).join()).toContain("ticket_min");
  });

  it("keeps 'none' on its own in relationship_to_ovni", () => {
    expect(messages(lp({ relationship_to_ovni: ["none", "lp"] })).join()).toContain("none");
  });

  it("requires can_amplify when the person owns a channel", () => {
    const channel = [{ type: "podcast", name: "Fake Show", audience_size: null }];
    expect(messages(lp({ owned_channels: channel, can_amplify: false })).join()).toContain("can_amplify");
    expect(validateRecord(lp({ owned_channels: channel, can_amplify: true })).ok).toBe(true);
  });

  it("requires a consent value", () => {
    expect(messages(lp({ consent: "maybe" })).join()).toContain("consent");
  });
});

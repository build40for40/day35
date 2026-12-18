import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const BASE = "https://build40for40.com/day35/api";

describe("api", () => {
  it("answers the health check", async () => {
    const response = await exports.default.fetch(`${BASE}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("answers 404 for an unknown route", async () => {
    const response = await exports.default.fetch(`${BASE}/nope`);
    expect(response.status).toBe(404);
  });
});

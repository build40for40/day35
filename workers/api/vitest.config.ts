import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      // A fake token so the tests can save a morning run.
      miniflare: { bindings: { PLAYS_TOKEN: "test-token" } },
    }),
  ],
});

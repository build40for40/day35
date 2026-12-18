import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations(new URL("./migrations", import.meta.url).pathname);
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          // Fake secrets: a token so the tests can save a morning run, and a Voyage key so search routes are switched on.
          bindings: { PLAYS_TOKEN: "test-token", VOYAGE_API_KEY: "test-voyage-key", TEST_MIGRATIONS: migrations },
        },
      }),
    ],
    test: { setupFiles: ["./src/test/apply-migrations.ts"] },
  };
});

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { StoreError } from "../store/index.ts";
import { apiTypes, renderScriptRun, runScript } from "./execute.ts";
import { op } from "./operations.ts";

const saved: string[] = [];
const OPS = {
  saveNote: op({
    title: "Save note",
    description: "Save a fake note. Returns how many notes there are.",
    schema: z.object({ text: z.string().min(1) }),
    run: async ({ text }) => saved.push(text),
  }),
  getNote: op({
    tool: "get_note",
    title: "Get note",
    description: "One fake note by its position.",
    schema: z.object({ index: z.number().int() }),
    run: async ({ index }) => {
      if (saved[index] === undefined) throw new StoreError(404, `No note ${index}`);
      return saved[index];
    },
  }),
};

describe("runScript", () => {
  it("chains calls and returns the script's value with its console lines", async () => {
    const run = await runScript(
      `async () => { const count = await day35.saveNote({ text: "fake" }); console.log("saved", count); return day35.getNote({ index: count - 1 }); }`,
      OPS,
      env.LOADER,
    );
    expect(run).toMatchObject({ result: "fake", calls: ["saveNote", "getNote"] });
    expect(run.logs).toEqual(["saved 1"]);
  });

  it("checks input against the schema and names the call that failed", async () => {
    const run = await runScript(`async () => { await day35.saveNote({ text: "kept" }); await day35.saveNote({ text: "" }); }`, OPS, env.LOADER);
    expect(run.error).toMatch(/day35.saveNote: .*text/s);
    expect(renderScriptRun(run)).toMatch(/Finished before it: day35.saveNote\./);
    expect((await runScript(`async () => day35.getNote({ index: 99 })`, OPS, env.LOADER)).error).toMatch(/day35.getNote: No note 99/);
  });

  it("has no network and no bindings", async () => {
    expect((await runScript(`async () => typeof env + typeof DB + typeof LOADER`, OPS, env.LOADER)).result).toBe("undefinedundefinedundefined");
    expect((await runScript(`async () => (await fetch("https://example.com")).status`, OPS, env.LOADER)).error).toBeTruthy();
  });
});

describe("apiTypes", () => {
  it("declares every operation under day35 with its description", () => {
    const types = apiTypes(OPS);
    expect(types).toContain("declare const day35:");
    expect(types).toMatch(/saveNote: \(input: SaveNoteInput\) => Promise<any>/);
    expect(types).toContain("Save a fake note.");
    expect(types).not.toContain("codemode");
  });
});

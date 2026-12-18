import { describe, expect, it } from "vitest";
import { textHash } from "./hash.ts";

describe("textHash", () => {
  it("gives the SHA-256 hex digest of the UTF-8 text", async () => {
    expect(await textHash("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(await textHash("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("is stable and tells accents apart", async () => {
    expect(await textHash("réseau")).toBe(await textHash("réseau"));
    expect(await textHash("réseau")).not.toBe(await textHash("reseau"));
  });
});

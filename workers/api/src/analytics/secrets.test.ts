import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, isValidEncryptionKey } from "./secrets.ts";

// Made up keys: 32 counting bytes, base64 encoded at run time.
const keyFrom = (start: number) => btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => start + i)));
const KEY = keyFrom(0);
const OTHER = keyFrom(31);

describe("encryptSecret", () => {
  it("round trips, and the stored value doesn't contain the secret", async () => {
    const stored = await encryptSecret("fake-unipile-key-123", KEY, "t1");
    expect(stored).not.toContain("fake-unipile-key-123");
    expect(stored.startsWith("v1.")).toBe(true);
    expect(await decryptSecret(stored, KEY, "t1")).toBe("fake-unipile-key-123");
  });
  it("uses a fresh iv each time", async () => {
    expect(await encryptSecret("same", KEY, "t1")).not.toBe(await encryptSecret("same", KEY, "t1"));
  });
  it("won't decrypt with another key, for another tenant, or when damaged", async () => {
    const stored = await encryptSecret("fake-unipile-key-123", KEY, "t1");
    expect(await decryptSecret(stored, OTHER, "t1")).toBeNull();
    expect(await decryptSecret(stored, KEY, "t2")).toBeNull();
    expect(await decryptSecret(stored.slice(0, -4) + "AAAA", KEY, "t1")).toBeNull();
    expect(await decryptSecret("garbage", KEY, "t1")).toBeNull();
    expect(await decryptSecret(stored, "not-a-key", "t1")).toBeNull();
  });
  it("only accepts a 32 byte base64 key", () => {
    expect(isValidEncryptionKey(KEY)).toBe(true);
    for (const bad of [undefined, "", "short", "!!!", btoa("x".repeat(16))]) expect(isValidEncryptionKey(bad as string | undefined)).toBe(false);
  });
});

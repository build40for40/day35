/**
 * AES-GCM for a tenant's stored credentials. The key is one Worker secret (base64 of 32 random bytes). The tenant id is
 * bound in as additional data, so a ciphertext copied into another tenant's row fails to decrypt.
 * Format: `v1.<iv>.<ciphertext>`, both base64.
 */

const b64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const unb64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const enc = new TextEncoder();

async function importKey(keyB64: string): Promise<CryptoKey> {
  let raw: Uint8Array;
  try {
    raw = unb64(keyB64.trim());
  } catch {
    throw new Error("The encryption key isn't valid base64");
  }
  if (raw.byteLength !== 32) throw new Error("The encryption key must be 32 bytes, base64 encoded");
  return crypto.subtle.importKey("raw", raw as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptSecret(plain: string, keyB64: string, tenantId: string): Promise<string> {
  const key = await importKey(keyB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(tenantId) }, key, enc.encode(plain)));
  return `v1.${b64(iv)}.${b64(cipher)}`;
}

/** Returns null for anything that doesn't decrypt: a wrong key, another tenant's row, a damaged value. */
export async function decryptSecret(stored: string, keyB64: string, tenantId: string): Promise<string | null> {
  try {
    const [version, iv, cipher] = stored.split(".");
    if (version !== "v1" || !iv || !cipher) return null;
    const key = await importKey(keyB64);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) as BufferSource, additionalData: enc.encode(tenantId) }, key, unb64(cipher) as BufferSource);
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

export const isValidEncryptionKey = (keyB64: string | undefined): keyB64 is string => {
  if (!keyB64) return false;
  try {
    return unb64(keyB64.trim()).byteLength === 32;
  } catch {
    return false;
  }
};

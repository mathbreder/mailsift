/**
 * Truncated SHA-256 of a text, as lowercase hex. Used by the AI audit trail to
 * identify a model response without storing it.
 */

const DIGEST_HEX_LENGTH = 16;

export async function responseDigest(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const hex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, DIGEST_HEX_LENGTH);
}

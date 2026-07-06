/**
 * Helpers for comparing email addresses.
 *
 * Thunderbird headers (`From`, `To`, `Cc`) are often formatted as
 * "Display Name <address@example.com>" rather than a bare address, so
 * comparisons must extract and normalize the address first.
 */

/**
 * Extracts and normalizes the bare address from a header value such as
 * "Name <user@example.com>" or a plain "user@example.com".
 */
export function extractEmailAddress(raw: string): string {
  const match = raw.match(/<([^<>]+)>/);
  const address = match ? match[1] : raw;
  return address.trim().toLowerCase();
}

/**
 * Extracts and normalizes the domain portion of an address, using the
 * same display-name-aware extraction as `extractEmailAddress` (e.g.
 * "Name <user@example.com>" or "user@example.com" → "example.com").
 * Returns an empty string if no `@` is found.
 */
export function domainOf(raw: string): string {
  const address = extractEmailAddress(raw);
  const at = address.lastIndexOf('@');
  return at === -1 ? '' : address.slice(at + 1);
}

/**
 * Whether any address in `recipients` matches any of `myEmails`
 * (case-insensitive, ignoring display names).
 */
export function isAddressedToAny(
  recipients: readonly string[],
  myEmails: readonly string[]
): boolean {
  if (myEmails.length === 0) return false;

  const mySet = new Set(myEmails.map((e) => e.trim().toLowerCase()));
  return recipients.some((r) => mySet.has(extractEmailAddress(r)));
}

/**
 * Extracts the display name portion of a header value such as
 * "Name <user@example.com>", returning undefined for a bare address
 * or an empty name (e.g. `<user@example.com>`).
 */
export function extractDisplayName(raw: string): string | undefined {
  const match = raw.match(/^\s*"?([^"<]*?)"?\s*<[^<>]+>\s*$/);
  const name = match?.[1]?.trim();
  return name && name.length > 0 ? name : undefined;
}

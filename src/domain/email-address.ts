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

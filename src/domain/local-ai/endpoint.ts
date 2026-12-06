const LOOPBACK_ENDPOINT_PATTERN = /^http:\/\/(127\.0\.0\.1|localhost)(?::(\d{1,5}))?\/?$/;
const MIN_PORT = 1024;
const MAX_PORT = 65535;
const MAX_ENDPOINT_LENGTH = 64;

/**
 * True when the value is a literal loopback origin (`http://127.0.0.1` or
 * `http://localhost`, optional port 1024-65535, no credentials, path, query
 * or fragment). Mirrors the check done by the privileged bridge so that a
 * remote value is refused before any request is built.
 */
export function isLoopbackEndpoint(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ENDPOINT_LENGTH) {
    return false;
  }
  const match = LOOPBACK_ENDPOINT_PATTERN.exec(value);
  if (!match) return false;
  if (match[2] === undefined) return true;
  const port = Number(match[2]);
  return Number.isInteger(port) && port >= MIN_PORT && port <= MAX_PORT;
}

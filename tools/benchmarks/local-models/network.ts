export class NonLoopbackEndpointError extends Error {
  constructor() {
    super('Endpoint must be an http loopback address (127.0.0.0/8, localhost or [::1]) without credentials.');
    this.name = 'NonLoopbackEndpointError';
  }
}

const IPV4_LOOPBACK = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/**
 * Accepts only plain-http loopback endpoints. The benchmark never talks to a
 * non-local address, so every adapter and the config parser go through here.
 */
export function assertLoopbackUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new NonLoopbackEndpointError();
  }
  if (url.protocol !== 'http:' || url.username !== '' || url.password !== '') {
    throw new NonLoopbackEndpointError();
  }
  const host = url.hostname;
  const match = IPV4_LOOPBACK.exec(host);
  const ipv4 = match !== null && match.slice(1).every((part) => Number(part) <= 255);
  if (!ipv4 && host !== 'localhost' && host !== '[::1]') {
    throw new NonLoopbackEndpointError();
  }
  return url;
}

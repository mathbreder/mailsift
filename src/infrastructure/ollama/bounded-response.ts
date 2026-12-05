/** Upper bound, in bytes, for the HTTP body of one AI response (the envelope, not only the model text). */
export const MAX_HTTP_BODY_BYTES = 262_144;

export class ResponseBodyTooLargeError extends Error {
  constructor() {
    super('The response body exceeds the size limit.');
    this.name = 'ResponseBodyTooLargeError';
  }
}

/**
 * Reads a response body as text, stopping as soon as it exceeds `maxBytes`,
 * so an oversized response is never buffered in full. A declared
 * `Content-Length` above the limit is rejected before any byte is read.
 * Reading happens under whatever abort signal the request was made with, so
 * the request timeout covers body consumption too.
 */
export async function readBoundedText(
  response: Response,
  maxBytes: number = MAX_HTTP_BODY_BYTES
): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new ResponseBodyTooLargeError();
  }
  if (!response.body) {
    return response.text();
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let received = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw new ResponseBodyTooLargeError();
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

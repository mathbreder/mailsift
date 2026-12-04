import { describe, expect, it } from 'vitest';
import {
  extractMimeEntries,
  isAttachmentPart,
  MIME_MAX_DEPTH,
  MIME_MAX_PARTS,
  type MimePartNode,
} from '../../../src/domain/mime/mime-entries';

/**
 * Copies `fields` and adds a `body` getter that throws, so any read of an
 * attachment's body fails the test. Built with defineProperty (not spread) so
 * the getter is not invoked during setup.
 */
function guarded(fields: MimePartNode, label: string): MimePartNode {
  return Object.defineProperty({ ...fields }, 'body', {
    enumerable: true,
    get(): never {
      throw new Error(`body of ${label} must never be read`);
    },
  }) as MimePartNode;
}

describe('extractMimeEntries: empty bodies', () => {
  it('reports an empty text/plain root without a body', () => {
    const entries = extractMimeEntries({
      contentType: 'text/plain',
      body: '',
      headers: { 'content-type': ['text/plain; charset=utf-8'] },
    });

    expect(entries).toEqual([
      {
        contentType: 'text/plain',
        disposition: undefined,
        filename: undefined,
        isAttachment: false,
        hasBody: false,
      },
    ]);
  });

  it('treats a missing body the same as an empty one', () => {
    const [entry] = extractMimeEntries({ contentType: 'text/html' });

    expect(entry.hasBody).toBe(false);
    expect(entry.isAttachment).toBe(false);
  });

  it('returns no entries for a missing or non-object root', () => {
    expect(extractMimeEntries(undefined)).toEqual([]);
    expect(extractMimeEntries(null)).toEqual([]);
  });
});

describe('extractMimeEntries: nested multipart', () => {
  it('walks multipart/mixed > multipart/alternative and flags body vs attachment parts', () => {
    const root: MimePartNode = {
      contentType: 'multipart/mixed',
      headers: { 'content-type': ['multipart/mixed; boundary="outer"'] },
      parts: [
        {
          contentType: 'multipart/alternative',
          parts: [
            { contentType: 'text/plain', body: 'Hello from example.com.' },
            { contentType: 'text/html', body: '<p>Hello</p>' },
          ],
        },
        guarded(
          {
            contentType: 'application/pdf',
            headers: {
              'content-type': ['application/pdf; name="report.pdf"'],
              'content-disposition': ['attachment; filename="report.pdf"'],
            },
          },
          'report.pdf'
        ),
      ],
    };

    expect(extractMimeEntries(root)).toEqual([
      {
        contentType: 'multipart/mixed',
        disposition: undefined,
        filename: undefined,
        isAttachment: false,
        hasBody: false,
      },
      {
        contentType: 'multipart/alternative',
        disposition: undefined,
        filename: undefined,
        isAttachment: false,
        hasBody: false,
      },
      {
        contentType: 'text/plain',
        disposition: undefined,
        filename: undefined,
        isAttachment: false,
        hasBody: true,
      },
      {
        contentType: 'text/html',
        disposition: undefined,
        filename: undefined,
        isAttachment: false,
        hasBody: true,
      },
      {
        contentType: 'application/pdf',
        disposition: 'attachment',
        filename: 'report.pdf',
        isAttachment: true,
        hasBody: false,
      },
    ]);
  });
});

describe('extractMimeEntries: attachment bodies are never read', () => {
  it('does not touch the body of an attachment (getter throws on access)', () => {
    const entries = extractMimeEntries({
      contentType: 'multipart/mixed',
      parts: [
        { contentType: 'text/plain', body: 'Body text.' },
        guarded(
          {
            contentType: 'application/zip',
            headers: { 'content-disposition': ['attachment; filename="archive.zip"'] },
          },
          'archive.zip'
        ),
      ],
    });

    expect(entries[2]).toMatchObject({ filename: 'archive.zip', isAttachment: true, hasBody: false });
  });

  it('treats an inline part with a file name as an attachment and does not read it', () => {
    const entries = extractMimeEntries({
      contentType: 'multipart/related',
      parts: [
        guarded(
          {
            contentType: 'image/png',
            headers: { 'content-disposition': ['inline; filename="logo.png"'] },
          },
          'logo.png'
        ),
      ],
    });

    expect(entries[1]).toMatchObject({ filename: 'logo.png', isAttachment: true, hasBody: false });
  });

  it('does not read a text/plain part declared as an attachment', () => {
    const entries = extractMimeEntries(
      guarded(
        {
          contentType: 'text/plain',
          headers: { 'content-disposition': ['attachment; filename="notes.txt"'] },
        },
        'notes.txt'
      )
    );

    expect(entries[0]).toMatchObject({ filename: 'notes.txt', isAttachment: true, hasBody: false });
  });

  it('does not read bodies nested beneath an attached message/rfc822', () => {
    const entries = extractMimeEntries({
      contentType: 'multipart/mixed',
      parts: [
        {
          contentType: 'message/rfc822',
          headers: { 'content-disposition': ['attachment; filename="forwarded.eml"'] },
          parts: [
            {
              contentType: 'multipart/alternative',
              parts: [guarded({ contentType: 'text/plain' }, 'nested text')],
            },
          ],
        },
      ],
    });

    expect(entries.map((entry) => [entry.contentType, entry.hasBody])).toEqual([
      ['multipart/mixed', false],
      ['message/rfc822', false],
      ['multipart/alternative', false],
      ['text/plain', false],
    ]);
  });

  it('isAttachmentPart reads headers only', () => {
    expect(
      isAttachmentPart(
        guarded(
          {
            contentType: 'application/octet-stream',
            headers: { 'content-disposition': ['attachment; filename="data.bin"'] },
          },
          'data.bin'
        )
      )
    ).toBe(true);
    expect(isAttachmentPart({ contentType: 'text/plain', body: 'plain' })).toBe(false);
    expect(isAttachmentPart(undefined)).toBe(false);
  });
});

describe('extractMimeEntries: file names', () => {
  it('decodes RFC 5987 extended filename* values', () => {
    const [entry] = extractMimeEntries({
      contentType: 'application/pdf',
      headers: {
        'content-disposition': ["attachment; filename*=UTF-8''Relat%C3%B3rio%20final.pdf"],
      },
    });

    expect(entry.filename).toBe('Relatório final.pdf');
  });

  it('joins RFC 2231 continuation segments', () => {
    const [entry] = extractMimeEntries({
      contentType: 'application/pdf',
      headers: {
        'content-disposition': [
          'attachment; filename*0="very-long-"; filename*1="name-part.pdf"',
        ],
      },
    });

    expect(entry.filename).toBe('very-long-name-part.pdf');
  });

  it('prefers filename* over a plain filename', () => {
    const [entry] = extractMimeEntries({
      contentType: 'application/pdf',
      headers: {
        'content-disposition': [
          "attachment; filename=\"fallback.pdf\"; filename*=UTF-8''%E2%82%AC-rates.pdf",
        ],
      },
    });

    expect(entry.filename).toBe('€-rates.pdf');
  });

  it('decodes RFC 2047 encoded words in a quoted file name', () => {
    const [entry] = extractMimeEntries({
      contentType: 'application/pdf',
      headers: {
        'content-disposition': ['attachment; filename="=?UTF-8?Q?Nota_fiscal_=C3=A7.pdf?="'],
      },
    });

    expect(entry.filename).toBe('Nota fiscal ç.pdf');
  });

  it('falls back to the Content-Type name parameter and then to part.name', () => {
    const [fromType] = extractMimeEntries({
      contentType: 'image/jpeg',
      headers: {
        'content-type': ['image/jpeg; name="photo.jpg"'],
        'content-disposition': ['attachment'],
      },
    });
    const [fromPartName] = extractMimeEntries({
      contentType: 'image/jpeg',
      name: 'scan.jpg',
      headers: { 'content-disposition': ['attachment'] },
    });

    expect(fromType.filename).toBe('photo.jpg');
    expect(fromPartName.filename).toBe('scan.jpg');
  });

  it('removes control characters from the file name', () => {
    const [entry] = extractMimeEntries({
      contentType: 'application/pdf',
      headers: { 'content-disposition': ['attachment; filename="bad\u0007name.pdf"'] },
    });

    expect(entry.filename).toBe('badname.pdf');
  });
});

describe('extractMimeEntries: multiple and malformed headers', () => {
  it('uses the first Content-Disposition value when several are present', () => {
    const [entry] = extractMimeEntries({
      contentType: 'application/pdf',
      headers: {
        'content-disposition': ['attachment; filename="first.pdf"', 'inline; filename="second.pdf"'],
      },
    });

    expect(entry).toMatchObject({ disposition: 'attachment', filename: 'first.pdf', isAttachment: true });
  });

  it('does not throw on an unterminated quoted filename', () => {
    const [entry] = extractMimeEntries({
      contentType: 'application/octet-stream',
      headers: { 'content-disposition': ['attachment; filename="broken'] },
    });

    expect(entry.isAttachment).toBe(true);
    expect(entry.filename).toBe('broken');
  });

  it('ignores a filename parameter without a value', () => {
    const [entry] = extractMimeEntries({
      contentType: 'text/plain',
      headers: { 'content-disposition': ['inline; filename='] },
      body: 'Still readable.',
    });

    expect(entry.filename).toBeUndefined();
    expect(entry.hasBody).toBe(true);
  });

  it('ignores non-string header values and non-array children without throwing', () => {
    const malformed: MimePartNode = {
      contentType: 'text/plain',
      headers: { 'content-type': [42 as unknown as string] },
      parts: 'not-an-array' as unknown as MimePartNode[],
      body: 'Body.',
    };

    expect(() => extractMimeEntries(malformed)).not.toThrow();
    expect(extractMimeEntries(malformed)).toHaveLength(1);
  });
});

describe('extractMimeEntries: bounds', () => {
  it(`stops descending after MIME_MAX_DEPTH levels (${MIME_MAX_DEPTH})`, () => {
    let node: MimePartNode = { contentType: 'text/plain', body: 'deepest' };
    for (let level = 0; level < MIME_MAX_DEPTH + 10; level++) {
      node = { contentType: 'multipart/mixed', parts: [node] };
    }

    const entries = extractMimeEntries(node);

    expect(entries).toHaveLength(MIME_MAX_DEPTH + 1);
    expect(entries.every((entry) => !entry.hasBody)).toBe(true);
  });

  it(`stops after MIME_MAX_PARTS entries (${MIME_MAX_PARTS})`, () => {
    const children: MimePartNode[] = Array.from({ length: MIME_MAX_PARTS * 3 }, (_, index) => ({
      contentType: 'text/plain',
      body: `part ${index}`,
    }));

    const entries = extractMimeEntries({ contentType: 'multipart/mixed', parts: children });

    expect(entries).toHaveLength(MIME_MAX_PARTS);
    expect(entries[0].hasBody).toBe(false);
    expect(entries[1]).toMatchObject({ contentType: 'text/plain', hasBody: true });
  });
});

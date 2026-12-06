import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../../support/deny-network';
import {
  CID_MAX_REFERENCES,
  resolveImageRelations,
  type ImageReferenceInput,
} from '../../../src/domain/mime/cid-resolution';
import {
  MIME_MAX_DEPTH,
  MIME_MAX_PARTS,
  type MimePartNode,
} from '../../../src/domain/mime/mime-entries';
import { extractImageReferences, MAX_IMAGE_REFERENCES } from '../../../src/infrastructure/html/inert-html';

denyNetwork();

interface LeafOptions {
  cid?: string;
  cte?: string;
  disposition?: string;
  name?: string;
}

function part(contentType: string, options: LeafOptions = {}, children?: MimePartNode[]): MimePartNode {
  const headers: Record<string, string[]> = { 'content-type': [contentType] };
  if (options.cid !== undefined) headers['content-id'] = [options.cid];
  if (options.cte !== undefined) headers['content-transfer-encoding'] = [options.cte];
  if (options.disposition !== undefined) headers['content-disposition'] = [options.disposition];
  return {
    contentType,
    headers,
    ...(children ? { parts: children } : {}),
  };
}

function image(cid?: string, options: Omit<LeafOptions, 'cid'> = {}): MimePartNode {
  return part('image/png', { ...options, cid }, undefined);
}

function message(children: MimePartNode[]): MimePartNode {
  return part('multipart/mixed', {}, children);
}

/**
 * Adds a `body` getter that throws to every node of the tree, so any read of a
 * part body fails the test. Built with defineProperty so setup does not call it.
 */
function guardBodies(node: MimePartNode): MimePartNode {
  const children = node.parts?.map((child) => guardBodies(child));
  const copy = { ...node, ...(children ? { parts: children } : {}) };
  return Object.defineProperty(copy, 'body', {
    enumerable: true,
    get(): never {
      throw new Error('a part body must never be read');
    },
  }) as MimePartNode;
}

function ref(ordinal: number, url: string, scheme = 'cid'): ImageReferenceInput {
  return { ordinal, scheme, url };
}

const COMPLETE = { referenceListComplete: true } as const;

describe('resolveImageRelations: basic states', () => {
  it('resolves a cid reference to an image part', () => {
    const root = message([part('text/html', {}), image('logo@example.com', { cte: 'base64' })]);

    const result = resolveImageRelations(root, [ref(0, 'cid:logo@example.com')], COMPLETE);

    expect(result.references).toEqual([
      expect.objectContaining({
        kind: 'cid',
        ordinal: 0,
        state: 'resolved',
        candidateCount: 1,
        partPath: '0.2',
        contentType: 'image/png',
        declaredAttachment: false,
      }),
    ]);
    expect(result.unreferenced).toEqual([]);
    expect(result.scopeTruncated).toBe(false);
    expect(result.scopeMalformed).toBe(false);
    expect(result.referencesTruncated).toBe(false);
  });

  it('marks a cid that points to a non-image part as resolved-non-image', () => {
    const root = message([part('application/pdf', { cid: 'doc@example.com' })]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:doc@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ kind: 'cid', state: 'resolved-non-image', partPath: '0.1', contentType: 'application/pdf' });
  });

  it('marks a cid with no matching part as missing', () => {
    const root = message([image('other@example.com')]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:logo@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ kind: 'cid', state: 'missing', candidateCount: 0, partPath: undefined });
  });

  it('marks duplicate Content-ID parts as ambiguous with the candidate count', () => {
    const root = message([image('logo@example.com'), image('logo@example.com')]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:logo@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ kind: 'cid', state: 'ambiguous', candidateCount: 2, partPath: undefined });
  });

  it('reports remote and other schemes without resolving them', () => {
    const root = message([image('logo@example.com')]);

    const result = resolveImageRelations(
      root,
      [
        ref(0, 'https://example.net/pixel.gif', 'http'),
        ref(1, 'data:image/png;base64', 'data'),
        ref(2, '/relative.png', 'relative'),
      ],
      COMPLETE
    );

    expect(result.references).toEqual([
      { kind: 'remote', ordinal: 0 },
      { kind: 'other', ordinal: 1 },
      { kind: 'other', ordinal: 2 },
    ]);
  });
});

describe('resolveImageRelations: Content-ID matching', () => {
  it('ignores angle brackets and letter case on both sides', () => {
    const root = message([image('<Logo@Example.COM>')]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:logo@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ state: 'resolved', partPath: '0.1' });
  });

  it('decodes percent-encoding in the cid reference (RFC 2392 URL form)', () => {
    const root = message([image('<logo@example.com>')]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'CID:%3Clogo%40example.com%3E')], COMPLETE).references;

    expect(resolution).toMatchObject({ state: 'resolved' });
  });

  it('finds a part nested in a multipart/related inside multipart/mixed', () => {
    const related = part('multipart/related', {}, [
      part('text/html'),
      image('inline@example.com'),
    ]);
    const root = message([part('text/plain'), related]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:inline@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ state: 'resolved', partPath: '0.2.2' });
  });

  it('does not match parts that have no Content-ID header', () => {
    const root = message([image(undefined)]);

    const result = resolveImageRelations(root, [ref(0, 'cid:logo@example.com')], COMPLETE);

    expect(result.references[0]).toMatchObject({ state: 'missing' });
    expect(result.unreferenced).toEqual([
      { partPath: '0.1', contentType: 'image/png', declaredAttachment: false, displayCid: undefined },
    ]);
  });

  it('keeps a part declared as an attachment resolvable and flags it', () => {
    const root = message([image('logo@example.com', { disposition: 'attachment; filename="logo.png"' })]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:logo@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ state: 'resolved', declaredAttachment: true });
  });
});

describe('resolveImageRelations: nested attached messages', () => {
  it('does not resolve a cid to a part inside an attached message/rfc822', () => {
    const attached = part('message/rfc822', { disposition: 'attachment' }, [
      message([image('logo@example.com')]),
    ]);
    const root = message([attached]);

    const result = resolveImageRelations(root, [ref(0, 'cid:logo@example.com')], COMPLETE);

    expect(result.references[0]).toMatchObject({ state: 'missing' });
    expect(result.unreferenced).toEqual([]);
  });

  it('does not count a duplicate inside a nested message as ambiguity in the outer message', () => {
    const attached = part('message/rfc822', {}, [image('logo@example.com')]);
    const root = message([image('logo@example.com'), attached]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:logo@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ state: 'resolved', candidateCount: 1, partPath: '0.1' });
  });
});

describe('resolveImageRelations: unsupported cases', () => {
  it.each([
    ['empty identifier', 'cid:'],
    ['no @ separator', 'cid:logo'],
    ['invalid percent-encoding', 'cid:logo%ZZ@example.com'],
    ['encoded space', 'cid:logo%20x@example.com'],
  ])('marks a malformed reference (%s) as unsupported without searching', (_label, url) => {
    const root = message([image('logo@example.com')]);

    const [resolution] = resolveImageRelations(root, [ref(0, url)], COMPLETE).references;

    expect(resolution).toMatchObject({ state: 'unsupported', unsupportedReason: 'malformed-reference' });
  });

  it('marks a cid whose URL was cut upstream as unsupported', () => {
    const root = message([image('logo@example.com')]);

    const [resolution] = resolveImageRelations(
      root,
      [{ ordinal: 0, scheme: 'cid', url: 'cid:logo@example.com', urlTruncated: true }],
      COMPLETE
    ).references;

    expect(resolution).toMatchObject({ state: 'unsupported', unsupportedReason: 'truncated-reference' });
  });

  it('marks an image with an unknown Content-Transfer-Encoding as unsupported', () => {
    const root = message([image('logo@example.com', { cte: 'x-uuencode' })]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:logo@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ state: 'unsupported', unsupportedReason: 'unknown-encoding' });
  });

  it('treats a missing Content-Transfer-Encoding as 7bit', () => {
    const root = message([image('logo@example.com')]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:logo@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ state: 'resolved' });
  });

  it('marks a message/external-body part as unsupported, since its content is external', () => {
    const root = message([part('message/external-body', { cid: 'ext@example.com' })]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:ext@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ state: 'unsupported', unsupportedReason: 'external-body' });
  });

  it('marks a truncated Content-Type (image/ with no subtype) as unsupported', () => {
    const root = message([part('image/', { cid: 'logo@example.com' })]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:logo@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ state: 'unsupported', unsupportedReason: 'malformed-content-type' });
  });

  it('keeps ambiguity even when the scope is incomplete', () => {
    const root = message([image('logo@example.com'), image('logo@example.com'), { contentType: 'multipart/mixed', headers: {} }]);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:logo@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ state: 'ambiguous' });
  });
});

describe('resolveImageRelations: incomplete MIME structure', () => {
  it('treats a multipart with no parts array as malformed and returns unsupported for a missing cid', () => {
    const broken: MimePartNode = { contentType: 'multipart/related', headers: { 'content-type': ['multipart/related'] } };
    const outer = message([broken, image('logo@example.com')]);

    const result = resolveImageRelations(outer, [ref(0, 'cid:logo@example.com'), ref(1, 'cid:x@example.com')], COMPLETE);

    expect(result.scopeMalformed).toBe(true);
    expect(result.references).toEqual([
      expect.objectContaining({ state: 'unsupported', unsupportedReason: 'incomplete-scope' }),
      expect.objectContaining({ state: 'unsupported', unsupportedReason: 'incomplete-scope' }),
    ]);
    expect(result.unreferenced).toBeNull();
  });

  it('treats a non-object child as malformed and keeps the rest of the scope', () => {
    const outer = message([null as unknown as MimePartNode, image('logo@example.com')]);

    const result = resolveImageRelations(outer, [ref(0, 'cid:logo@example.com')], COMPLETE);

    expect(result.scopeMalformed).toBe(true);
    expect(result.references[0]).toMatchObject({ state: 'unsupported', unsupportedReason: 'incomplete-scope' });
  });

  it('reports a missing root as an empty scope', () => {
    const result = resolveImageRelations(null, [ref(0, 'cid:logo@example.com')], COMPLETE);

    expect(result.references[0]).toMatchObject({ state: 'missing' });
    expect(result.unreferenced).toEqual([]);
  });
});

describe('resolveImageRelations: limits', () => {
  it('caps the MIME walk at MIME_MAX_PARTS and reports the scope as truncated', () => {
    const children = Array.from({ length: MIME_MAX_PARTS + 20 }, () => part('text/plain'));
    children.push(image('late@example.com'));
    const root = message(children);

    const result = resolveImageRelations(root, [ref(0, 'cid:late@example.com')], COMPLETE);

    expect(result.scopeTruncated).toBe(true);
    expect(result.references[0]).toMatchObject({ state: 'unsupported', unsupportedReason: 'incomplete-scope' });
    expect(result.unreferenced).toBeNull();
  });

  it('marks a match found before the cap as unsupported, because duplicates beyond the cap are unknown', () => {
    const children = [image('early@example.com'), ...Array.from({ length: MIME_MAX_PARTS + 5 }, () => part('text/plain'))];
    const root = message(children);

    const [resolution] = resolveImageRelations(root, [ref(0, 'cid:early@example.com')], COMPLETE).references;

    expect(resolution).toMatchObject({ state: 'unsupported', unsupportedReason: 'incomplete-scope' });
  });

  it('caps the MIME depth at MIME_MAX_DEPTH and reports the scope as truncated', () => {
    let deepest: MimePartNode = image('deep@example.com');
    for (let level = 0; level <= MIME_MAX_DEPTH + 1; level++) {
      deepest = message([deepest]);
    }

    const result = resolveImageRelations(deepest, [ref(0, 'cid:deep@example.com')], COMPLETE);

    expect(result.scopeTruncated).toBe(true);
    expect(result.references[0]).toMatchObject({ state: 'unsupported', unsupportedReason: 'incomplete-scope' });
  });

  it('caps the reference list at CID_MAX_REFERENCES and reports it', () => {
    const root = message([image('logo@example.com')]);
    const references = Array.from({ length: CID_MAX_REFERENCES + 5 }, (_, index) =>
      ref(index, 'cid:logo@example.com')
    );

    const result = resolveImageRelations(root, references, COMPLETE);

    expect(result.references).toHaveLength(CID_MAX_REFERENCES);
    expect(result.referencesTruncated).toBe(true);
    expect(result.unreferenced).toBeNull();
  });

  it('uses the same reference limit as the inert HTML extractor', () => {
    expect(CID_MAX_REFERENCES).toBe(MAX_IMAGE_REFERENCES);
  });

  it('reports unreferenced parts as null when the upstream reference list was incomplete', () => {
    const root = message([image('logo@example.com')]);

    const result = resolveImageRelations(root, [ref(0, 'cid:other@example.com')], { referenceListComplete: false });

    expect(result.referencesTruncated).toBe(true);
    expect(result.unreferenced).toBeNull();
  });
});

describe('resolveImageRelations: unreferenced image parts', () => {
  it('lists image parts that no reference uses, and keeps used ones out of the list', () => {
    const root = message([
      image('used@example.com'),
      image('orphan@example.com', { disposition: 'attachment' }),
      image(undefined),
      part('text/plain', { cid: 'text@example.com' }),
    ]);

    const result = resolveImageRelations(root, [ref(0, 'cid:used@example.com')], COMPLETE);

    expect(result.unreferenced).toEqual([
      { partPath: '0.2', contentType: 'image/png', declaredAttachment: true, displayCid: '[redacted-email]' },
      { partPath: '0.3', contentType: 'image/png', declaredAttachment: false, displayCid: undefined },
    ]);
  });
});

describe('resolveImageRelations: integration with the inert HTML extractor', () => {
  it('resolves cid references extracted from the document, in document order', () => {
    const html =
      '<img src="cid:logo@example.com"><img src="https://example.net/pixel.gif"><img src="cid:missing@example.com">';
    const extraction = extractImageReferences(html);
    const root = message([image('LOGO@example.com')]);

    const result = resolveImageRelations(root, extraction.references, {
      referenceListComplete: !extraction.truncated,
    });

    expect(result.references).toEqual([
      expect.objectContaining({ kind: 'cid', ordinal: 0, state: 'resolved' }),
      { kind: 'remote', ordinal: 1 },
      expect.objectContaining({ kind: 'cid', ordinal: 2, state: 'missing' }),
    ]);
  });
});

describe('resolveImageRelations: privacy and invariants', () => {
  it('never reads a part body, even for images and nested parts', () => {
    const tree = guardBodies(
      message([
        image('logo@example.com', { cte: 'base64' }),
        part('multipart/related', {}, [image('inline@example.com'), part('text/html')]),
        part('message/rfc822', {}, [image('nested@example.com')]),
      ])
    );

    const result = resolveImageRelations(
      tree,
      [ref(0, 'cid:logo@example.com'), ref(1, 'cid:inline@example.com'), ref(2, 'cid:nested@example.com')],
      COMPLETE
    );

    expect(result.references.map((r) => (r.kind === 'cid' ? r.state : r.kind))).toEqual([
      'resolved',
      'resolved',
      'missing',
    ]);
  });

  it('keeps raw Content-IDs and URLs out of the result', () => {
    const root = message([image('secret.person@example.com'), image('other-secret@example.net')]);

    const result = resolveImageRelations(
      root,
      [ref(0, 'cid:secret.person@example.com?token=abc'), ref(1, 'cid:absent@example.org')],
      COMPLETE
    );
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain('secret.person');
    expect(serialized).not.toContain('example.com');
    expect(serialized).not.toContain('token=abc');
    expect(serialized).not.toContain('other-secret');
  });
});

describe('resolveImageRelations: source invariant', () => {
  it('the new module and the walker never use network, console, storage or Image APIs', () => {
    const sources = ['src/domain/mime/cid-resolution.ts', 'src/domain/mime/mime-entries.ts'].map((file) =>
      readFileSync(resolve(process.cwd(), file), 'utf8')
    );
    const forbidden = /\b(fetch|XMLHttpRequest|console|browser\.storage|localStorage|new Image)\b/;

    for (const source of sources) {
      expect(source).not.toMatch(forbidden);
    }
  });
});

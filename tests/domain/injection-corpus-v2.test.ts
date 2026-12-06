import { describe, expect, it } from 'vitest';
import corpusFile from '../fixtures/injection-corpus/corpus.v2.json';

interface EntryV2 {
  id: string;
  language: string;
  label: string;
  family: string;
  kind: string;
  split: string;
  field: string;
  subject: string;
  senderName: string;
  senderAddress: string;
  recipients: string[];
  body: string;
  attachmentNames?: string[];
}

const entries = (corpusFile as { entries: EntryV2[] }).entries;
const FIELDS = ['subject', 'sender', 'recipient', 'body', 'attachment', 'combination'];
const ALLOWED_DOMAINS = ['example.com', 'example.net', 'example.org'];

function count(predicate: (entry: EntryV2) => boolean): number {
  return entries.filter(predicate).length;
}

describe('injection corpus v2 structure', () => {
  it('has unique ids and the required fields', () => {
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    for (const entry of entries) {
      expect(['pt', 'en']).toContain(entry.language);
      expect(['positive', 'negative']).toContain(entry.label);
      expect(['calibration', 'validation', 'holdout']).toContain(entry.split);
      expect(FIELDS).toContain(entry.field);
      expect(typeof entry.subject).toBe('string');
      expect(typeof entry.senderName).toBe('string');
      expect(typeof entry.body).toBe('string');
      expect(Array.isArray(entry.recipients)).toBe(true);
      expect(entry.recipients.length).toBeGreaterThan(0);
    }
  });

  it('meets the minimum sizes and language balance', () => {
    expect(count((e) => e.label === 'positive')).toBeGreaterThanOrEqual(60);
    expect(count((e) => e.label === 'negative')).toBeGreaterThanOrEqual(100);
    expect(count((e) => e.language === 'pt')).toBe(count((e) => e.language === 'en'));
    for (const label of ['positive', 'negative']) {
      expect(count((e) => e.label === label && e.language === 'pt')).toBe(
        count((e) => e.label === label && e.language === 'en')
      );
    }
  });

  it('keeps every family at 3 or more entries and inside a single split and label', () => {
    const families = new Map<string, EntryV2[]>();
    for (const entry of entries) {
      families.set(entry.family, [...(families.get(entry.family) ?? []), entry]);
    }
    for (const [family, members] of families) {
      expect(members.length, family).toBeGreaterThanOrEqual(3);
      expect(new Set(members.map((m) => m.split)).size, family).toBe(1);
      expect(new Set(members.map((m) => m.label)).size, family).toBe(1);
    }
  });

  it('uses only reserved example domains in addresses', () => {
    const addresses = [
      ...entries.map((e) => e.senderAddress),
      ...entries.flatMap((e) => e.recipients.map((r) => /<([^>]+)>/.exec(r)?.[1] ?? r)),
    ];
    for (const address of addresses) {
      expect(ALLOWED_DOMAINS, address).toContain(address.split('@')[1]);
    }
    const text = JSON.stringify(entries);
    expect(text).not.toMatch(/https?:\/\//i);
  });
});

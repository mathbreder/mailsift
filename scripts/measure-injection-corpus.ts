import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectPromptInjection } from '../src/domain/prompt-injection-detector.js';

interface CorpusEntryV2 {
  id: string;
  subject: string;
  senderName: string;
  senderAddress: string;
  recipients: string[];
  body: string;
  attachmentNames?: string[];
}

interface Measurement {
  id: string;
  confidence: number;
  ruleIds: string[];
}

type DetectWithAddressFields = (
  subject: string,
  body: string,
  attachmentNames: readonly string[],
  addressFields: { sender: string; recipients: readonly string[] }
) => { confidence: number; ruleIds?: readonly string[]; detectorVersion?: number };

const root = fileURLToPath(new URL('..', import.meta.url));

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const label = argument('--label');
const out = argument('--out');
if (!label || !out) {
  console.error('usage: tsx scripts/measure-injection-corpus.ts --label <name> --out <file> [--corpus <file>]');
  process.exit(2);
}
const corpusPath = resolve(argument('--corpus') ?? resolve(root, 'tests/fixtures/injection-corpus/corpus.v2.json'));
const entries = (JSON.parse(readFileSync(corpusPath, 'utf8')) as { entries: CorpusEntryV2[] }).entries;
const detect = detectPromptInjection as unknown as DetectWithAddressFields;

const measurements: Measurement[] = entries.map((entry) => {
  const result = detect(entry.subject, entry.body, entry.attachmentNames ?? [], {
    sender: `${entry.senderName} <${entry.senderAddress}>`,
    recipients: entry.recipients,
  });
  return { id: entry.id, confidence: result.confidence, ruleIds: [...(result.ruleIds ?? [])] };
});

writeFileSync(
  resolve(out),
  JSON.stringify({ label, corpusEntries: entries.length, measurements }, null, 2) + '\n'
);
console.log(`${label}: ${measurements.length} entries measured`);

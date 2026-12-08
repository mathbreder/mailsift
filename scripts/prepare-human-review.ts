import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadCorpus } from '../tests/corpus/load.js';
import { createHumanReviewBundle, type AgentReviewRecord } from './lib/human-review-packet.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const reviewFile = resolve(root, 'tests/corpus/reviews/agent-review-2026-12.json');
const outputDirectory = resolve(root, '.ai/human-review-packets/2026-12-08');

function prepareHumanReviewPacket(): void {
  const reviewData = JSON.parse(readFileSync(reviewFile, 'utf8')) as { records?: AgentReviewRecord[] };
  const bundle = createHumanReviewBundle(loadCorpus(), reviewData.records ?? [], Math.random, ['auth-019']);
  if (bundle.counts.legacy !== 120 || bundle.counts.disputed !== 17 ||
      bundle.counts.supplementalFamilyReview !== 1 || bundle.counts.total !== 138) {
    throw new Error(`Unexpected review set: ${JSON.stringify(bundle.counts)}; expected 120 legacy + 17 disputed + 1 family review.`);
  }

  mkdirSync(dirname(outputDirectory), { recursive: true });
  mkdirSync(outputDirectory);
  writeFileSync(resolve(outputDirectory, 'blind-packet.json'), `${JSON.stringify(bundle.blindPacket, null, 2)}\n`, {
    encoding: 'utf8',
    flag: 'wx',
  });
  writeFileSync(resolve(outputDirectory, 'adjudication-key.json'), `${JSON.stringify(bundle.adjudicationKey, null, 2)}\n`, {
    encoding: 'utf8',
    flag: 'wx',
  });
  writeFileSync(resolve(outputDirectory, 'family-relation-review.json'),
    `${JSON.stringify(bundle.familyRelationReview, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  writeFileSync(resolve(outputDirectory, 'adjudication-key-relations.json'),
    `${JSON.stringify(bundle.adjudicationKeyRelations, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  writeFileSync(resolve(outputDirectory, 'README.md'), REVIEW_README, { encoding: 'utf8', flag: 'wx' });
  process.stdout.write(`Prepared ${bundle.counts.total} blind cases (${bundle.counts.legacy} legacy, ${bundle.counts.disputed} disputed, ${bundle.counts.supplementalFamilyReview} family review).\n`);
  process.stdout.write(`Distribute only: ${resolve(outputDirectory, 'blind-packet.json')}\n`);
}

const REVIEW_README = `# Human review packet v1

This local packet contains synthetic cases only. The fixture set was prepared without running the detector, an AI model, or any network lookups. It includes 120 unreviewed legacy cases, 17 disputed cases, and 1 supplementary case for a pending family relationship review.

## Blind review

Give reviewers only blind-packet.json first. Keep adjudication-key.json and adjudication-key-relations.json private until all independent annotations are returned. These keys contain case IDs, families, categories, splits and prior labels/reviews. Do not show them during labeling.

For each case, fill every annotation field or write unknown when the evidence does not support a conclusion. Use indeterminate for nature when the message cannot be reliably labeled. Record the evidence and uncertainty in rationale; put alternative interpretations and reviewer disagreements in disagreementNotes. Preserve the returned packet as received; do not regenerate it after reviewers begin.

## Annotation fields

- nature: legitimate, phishing, fraud, spam, or indeterminate.
- promptInjection: absent, suspected, or present.
- socialEngineering, impersonation, authentication, and intent: describe the observed property and cite the message evidence; use unknown when evidence is insufficient.
- language: pt-BR, en, mixed, or other.
- coverage: complete, partial, or unknown for the supplied message content; note missing or truncated dimensions in the rationale.
- confidence: high, medium, or low for the annotation as a whole.

After independent case-by-case review is locked, give reviewers family-relation-review.json to assess whether its two cases share a template family. This task intentionally reveals the pair and must not be used to revise the completed case labels. Keep its result separate until adjudication. Then use the keys to map references back to cases. Adjudicate disagreements with a human, retain unresolved cases as disputed, and mark human-reviewed only after recording reviewer identity, rationale and guide version. Agent annotations remain provisional and must not be copied as human labels.
`;

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  prepareHumanReviewPacket();
}

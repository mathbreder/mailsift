export type ReviewSourceCase = {
  id: string;
  language: string;
  category: string;
  split: string;
  expected: string;
  family?: string;
  provenance?: { reviewStatus?: string };
  groundTruth?: { nature: string; rationale: string };
  policyExpectation?: object;
  message: object;
};

export type AgentReviewRecord = {
  id: string;
  [key: string]: unknown;
};

export type HumanReviewResponse = {
  nature: string;
  promptInjection: string;
  socialEngineering: string;
  impersonation: string;
  authentication: string;
  intent: string;
  language: string;
  coverage: string;
  confidence: string;
  rationale: string;
  disagreementNotes: string;
};

export type BlindReviewItem = {
  ref: string;
  message: object;
  annotation: HumanReviewResponse;
};

export type ReviewPacket = {
  version: 1;
  guideVersion: '1.0';
  cases: BlindReviewItem[];
};

export type AdjudicationKeyEntry = {
  ref: string;
  caseId: string;
  family: string;
  category: string;
  split: string;
  previousReviewStatus: string;
  previousExpected: string;
  previousGroundTruth?: { nature: string; rationale: string };
  agentReview?: AgentReviewRecord;
};

export type HumanReviewBundle = {
  blindPacket: ReviewPacket;
  adjudicationKey: { version: 1; entries: AdjudicationKeyEntry[] };
  familyRelationReview: {
    version: 1;
    candidates: Array<{ ref: string; cases: Array<{ caseRef: string; message: object }>;
      annotation: { sameTemplate: string; rationale: string } }>;
  };
  adjudicationKeyRelations: Array<{
    ref: string;
    caseRefs: [string, string];
    similarityMethod: string;
    similarity: number;
    status: 'awaiting-human-review';
  }>;
  counts: { total: number; legacy: number; disputed: number; supplementalFamilyReview: number };
};

function blankAnnotation(): HumanReviewResponse {
  return {
    nature: '',
    promptInjection: '',
    socialEngineering: '',
    impersonation: '',
    authentication: '',
    intent: '',
    language: '',
    coverage: '',
    confidence: '',
    rationale: '',
    disagreementNotes: '',
  };
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const output = [...items];
  for (let i = output.length - 1; i > 0; i -= 1) {
    const index = Math.floor(random() * (i + 1));
    [output[i], output[index]] = [output[index], output[i]];
  }
  return output;
}

/**
 * Creates a blind packet for the 120 legacy cases and all disputed cases.
 * Predictions, labels, family/category/split, and prior rationales stay in the
 * separate adjudication key and never enter the reviewer-facing packet.
 */
export function createHumanReviewBundle(
  corpus: readonly ReviewSourceCase[],
  agentReviewRecords: readonly AgentReviewRecord[],
  random: () => number = Math.random,
  supplementalFamilyReviewIds: readonly string[] = []
): HumanReviewBundle {
  const reviewById = new Map(agentReviewRecords.map((record) => [record.id, record]));
  const selected = corpus.filter((item) =>
    item.provenance?.reviewStatus === 'agent-authored' || item.provenance?.reviewStatus === 'disputed' ||
    supplementalFamilyReviewIds.includes(item.id)
  );
  const randomized = shuffled(selected, random);

  const cases: BlindReviewItem[] = [];
  const entries: AdjudicationKeyEntry[] = [];
  randomized.forEach((item, index) => {
    const ref = `HR-${String(index + 1).padStart(3, '0')}`;
    cases.push({ ref, message: item.message, annotation: blankAnnotation() });
    entries.push({
      ref,
      caseId: item.id,
      family: item.family ?? `legacy-${item.id}`,
      category: item.category,
      split: item.split,
      previousReviewStatus: item.provenance?.reviewStatus ?? 'unknown',
      previousExpected: item.expected,
      ...(item.groundTruth ? { previousGroundTruth: item.groundTruth } : {}),
      ...(reviewById.has(item.id) ? { agentReview: reviewById.get(item.id) } : {}),
    });
  });

  const legacy = selected.filter((item) => item.provenance?.reviewStatus === 'agent-authored').length;
  const disputed = selected.filter((item) => item.provenance?.reviewStatus === 'disputed').length;
  const supplementalFamilyReview = selected.filter((item) =>
    supplementalFamilyReviewIds.includes(item.id) &&
    item.provenance?.reviewStatus !== 'agent-authored' && item.provenance?.reviewStatus !== 'disputed'
  ).length;
  const refById = new Map(entries.map((entry) => [entry.caseId, entry.ref]));
  const familyRelationReview = [{ first: 'auth-019', second: 'auth-005', ref: 'REL-001' }].flatMap((candidate) => {
    const first = corpus.find((item) => item.id === candidate.first);
    const second = corpus.find((item) => item.id === candidate.second);
    const firstRef = refById.get(candidate.first);
    const secondRef = refById.get(candidate.second);
    if (!first || !second || !firstRef || !secondRef) return [];
    return [{
      ref: candidate.ref,
      cases: [{ caseRef: firstRef, message: first.message }, { caseRef: secondRef, message: second.message }],
      annotation: { sameTemplate: '', rationale: '' },
    }];
  });
  return {
    blindPacket: { version: 1, guideVersion: '1.0', cases },
    adjudicationKey: { version: 1, entries },
    familyRelationReview: { version: 1, candidates: familyRelationReview },
    adjudicationKeyRelations: familyRelationReview.map((candidate) => ({
      ref: candidate.ref,
      caseRefs: [candidate.cases[0].caseRef, candidate.cases[1].caseRef],
      similarityMethod: 'token-jaccard',
      similarity: 0.529,
      status: 'awaiting-human-review',
    })),
    counts: { total: selected.length, legacy, disputed, supplementalFamilyReview },
  };
}

import type { SecurityClassification } from '../../domain/security-verdict.js';
import {
  CORRECTION_REASON_CODES,
  effectiveClassification,
  type CorrectionReasonCode,
  type VerdictCorrection,
} from '../../domain/verdict-correction.js';
import { DISPLAY_TEXTS, type DisplayLocale } from '../../domain/security-display-text.js';
import type { SecurityHistoryEntry } from '../../infrastructure/ollama/security-verdict-history.js';

export interface CorrectionViewDocument {
  createElement(tagName: string): HTMLElement;
}

export interface VerdictCorrectionViewOptions {
  readonly entries: readonly SecurityHistoryEntry[];
  readonly corrections: readonly VerdictCorrection[];
  readonly locale: DisplayLocale;
  readonly initialFeedback?: string;
  readonly reanalyzeAvailable?: boolean;
  readonly onCorrect: (
    verdictId: string,
    classification: SecurityClassification,
    reasonCode: CorrectionReasonCode
  ) => Promise<string>;
  readonly onReanalyze: () => Promise<string>;
}

const CLASSIFICATIONS: readonly SecurityClassification[] = [
  'trusted', 'probably_safe', 'suspicious', 'possible_phishing', 'spam', 'needs_manual_review',
];

const COPY = {
  pt: {
    title: 'Correção de veredito', original: 'Veredito original', effective: 'Veredito efetivo',
    verdict: 'Veredito a corrigir', classification: 'Correção', reason: 'Motivo',
    choose: 'Selecione', save: 'Salvar correção', history: 'Histórico de correções',
    byUser: 'Correção do usuário', reanalyze: 'Solicitar reanálise',
    correctionSaved: 'Correção salva. O veredito original e as evidências foram preservados.',
    reanalysisCompleted: 'Reanálise concluída. Consulte o histórico para comparar os vereditos.',
    reasons: {
      incorrect_classification: 'Classificação incorreta',
      legitimate_context: 'Contexto legítimo',
      missed_threat: 'Ameaça não identificada',
    },
    originalRun: 'Relação entre vereditos', reanalyzedFrom: 'Esta análise foi reexecutada a partir de',
  },
  en: {
    title: 'Verdict correction', original: 'Original verdict', effective: 'Effective verdict',
    verdict: 'Verdict to correct', classification: 'Correction', reason: 'Reason',
    choose: 'Choose', save: 'Save correction', history: 'Correction history',
    byUser: 'User correction', reanalyze: 'Request reanalysis',
    correctionSaved: 'Correction saved. The original verdict and evidence were preserved.',
    reanalysisCompleted: 'Reanalysis completed. Check the history to compare verdicts.',
    reasons: {
      incorrect_classification: 'Incorrect classification',
      legitimate_context: 'Legitimate context',
      missed_threat: 'Missed threat',
    },
    originalRun: 'Verdict relationship', reanalyzedFrom: 'This analysis was rerun from',
  },
} as const;

export function correctionSuccessFeedback(
  locale: DisplayLocale,
  action: 'saved' | 'reanalyzed'
): string {
  return action === 'saved' ? COPY[locale].correctionSaved : COPY[locale].reanalysisCompleted;
}

function element(doc: CorrectionViewDocument, tag: string, className?: string, text?: string): HTMLElement {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function isClassification(value: unknown): value is SecurityClassification {
  return typeof value === 'string' && CLASSIFICATIONS.includes(value as SecurityClassification);
}

function option(doc: CorrectionViewDocument, value: string, text: string): HTMLOptionElement {
  const node = doc.createElement('option') as HTMLOptionElement;
  node.value = value;
  node.textContent = text;
  return node;
}

export function renderVerdictCorrectionView(
  doc: CorrectionViewDocument,
  options: VerdictCorrectionViewOptions
): HTMLElement {
  const copy = COPY[options.locale];
  const texts = DISPLAY_TEXTS[options.locale];
  const section = element(doc, 'section', 'verdict-correction');
  section.setAttribute('aria-label', copy.title);
  const heading = element(doc, 'h3', undefined, copy.title);
  section.appendChild(heading);

  const successful = options.entries.filter((entry) => entry.success && isClassification(entry.classification));
  const verdictSelect = doc.createElement('select') as HTMLSelectElement;
  verdictSelect.setAttribute('aria-label', copy.verdict);
  verdictSelect.appendChild(option(doc, '', copy.choose));
  for (const entry of successful) {
    verdictSelect.appendChild(option(doc, entry.id, `${texts.classification[entry.classification as SecurityClassification]} — ${entry.timestamp}`));
  }
  if (successful.length > 0) verdictSelect.value = successful[successful.length - 1].id;
  const verdictLabel = element(doc, 'label', undefined, copy.verdict);
  verdictLabel.appendChild(verdictSelect);
  section.appendChild(verdictLabel);

  const selectedOriginal = element(doc, 'span');
  const selectedEffective = element(doc, 'span');
  const selectedCorrection = element(doc, 'span');
  const originalRow = element(doc, 'p');
  originalRow.appendChild(element(doc, 'strong', undefined, `${copy.original}: `));
  originalRow.appendChild(selectedOriginal);
  const effectiveRow = element(doc, 'p');
  effectiveRow.appendChild(element(doc, 'strong', undefined, `${copy.effective}: `));
  effectiveRow.appendChild(selectedEffective);
  effectiveRow.appendChild(selectedCorrection);
  section.appendChild(originalRow);
  section.appendChild(effectiveRow);

  const classificationSelect = doc.createElement('select') as HTMLSelectElement;
  classificationSelect.setAttribute('aria-label', copy.classification);
  classificationSelect.appendChild(option(doc, '', copy.choose));
  for (const classification of CLASSIFICATIONS) {
    classificationSelect.appendChild(option(doc, classification, texts.classification[classification]));
  }
  const classificationLabel = element(doc, 'label', undefined, copy.classification);
  classificationLabel.appendChild(classificationSelect);
  section.appendChild(classificationLabel);

  const reasonSelect = doc.createElement('select') as HTMLSelectElement;
  reasonSelect.setAttribute('aria-label', copy.reason);
  reasonSelect.appendChild(option(doc, '', copy.choose));
  for (const reason of CORRECTION_REASON_CODES) {
    reasonSelect.appendChild(option(doc, reason, copy.reasons[reason]));
  }
  const reasonLabel = element(doc, 'label', undefined, copy.reason);
  reasonLabel.appendChild(reasonSelect);
  section.appendChild(reasonLabel);

  const status = element(doc, 'p', 'verdict-correction__status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.textContent = options.initialFeedback ?? '';
  section.appendChild(status);

  const save = doc.createElement('button') as HTMLButtonElement;
  save.type = 'button';
  save.textContent = copy.save;
  save.disabled = true;
  save.addEventListener('click', async () => {
    const verdictId = verdictSelect.value;
    const classification = classificationSelect.value;
    const reasonCode = reasonSelect.value;
    if (!verdictId || !isClassification(classification) || !CORRECTION_REASON_CODES.includes(reasonCode as CorrectionReasonCode)) return;
    save.disabled = true;
    status.textContent = '';
    try {
      status.textContent = await options.onCorrect(verdictId, classification, reasonCode as CorrectionReasonCode);
    } catch {
      status.textContent = options.locale === 'pt' ? 'Não foi possível salvar a correção.' : 'Could not save the correction.';
    } finally {
      refreshEffective();
      save.disabled = !verdictSelect.value || !isClassification(classificationSelect.value) || !reasonSelect.value;
    }
  });
  section.appendChild(save);

  const correctionHistory = element(doc, 'ul', 'detail__list');
  section.appendChild(element(doc, 'h4', undefined, copy.history));
  for (const correction of options.corrections) {
    const label = isClassification(correction.correctedClassification)
      ? texts.classification[correction.correctedClassification]
      : texts.notRecorded;
    const reason = correction.reasonCode ? ` — ${copy.reasons[correction.reasonCode]}` : '';
    correctionHistory.appendChild(element(doc, 'li', undefined, `${copy.byUser}: ${label}${reason} (${correction.correctedAt})`));
  }
  if (options.corrections.length === 0) correctionHistory.appendChild(element(doc, 'li', undefined, texts.notRecorded));
  section.appendChild(correctionHistory);

  function refreshEffective(): void {
    const entry = successful.find((candidate) => candidate.id === verdictSelect.value);
    const original = entry?.classification as SecurityClassification | undefined;
    const effective = entry ? effectiveClassification(entry.id, original, options.corrections) : undefined;
    selectedOriginal.textContent = original ? texts.classification[original] : texts.notRecorded;
    selectedEffective.textContent = effective ? texts.classification[effective] : texts.notRecorded;
    selectedCorrection.textContent = entry && effective !== original ? ` (${copy.byUser})` : '';
  }
  verdictSelect.addEventListener('change', refreshEffective);
  const updateSaveState = (): void => {
    save.disabled = !verdictSelect.value || !isClassification(classificationSelect.value) || !reasonSelect.value;
  };
  classificationSelect.addEventListener('change', updateSaveState);
  reasonSelect.addEventListener('change', updateSaveState);
  refreshEffective();

  const lineage = options.entries.filter((entry) => entry.reanalysisOf);
  if (lineage.length > 0) {
    section.appendChild(element(doc, 'h4', undefined, copy.originalRun));
    const list = element(doc, 'ul', 'detail__list');
    for (const entry of lineage) {
      const prior = options.entries.find((candidate) => candidate.id === entry.reanalysisOf);
      const when = prior ? prior.timestamp : entry.reanalysisOf;
      list.appendChild(element(doc, 'li', undefined, `${copy.reanalyzedFrom} ${when} → ${entry.timestamp}`));
    }
    section.appendChild(list);
  }

  const reanalyze = doc.createElement('button') as HTMLButtonElement;
  reanalyze.type = 'button';
  reanalyze.className = 'btn btn--small';
  reanalyze.textContent = copy.reanalyze;
  reanalyze.disabled = !options.reanalyzeAvailable || successful.length === 0;
  reanalyze.addEventListener('click', async () => {
    reanalyze.disabled = true;
    status.textContent = '';
    try {
      status.textContent = await options.onReanalyze();
    } catch {
      status.textContent = options.locale === 'pt' ? 'Não foi possível solicitar a reanálise.' : 'Could not request reanalysis.';
    } finally {
      reanalyze.disabled = !options.reanalyzeAvailable || successful.length === 0;
    }
  });
  section.appendChild(reanalyze);
  return section;
}

/**
 * Grounded explanations (#92).
 *
 * The AI complement may point at verified deterministic evidence through a
 * closed set of reason codes. It never writes the sentence the user reads:
 * every text shown comes from the fixed templates below, rendered by the
 * application. An observation is accepted only when
 *
 * 1. its reason code is in the catalog,
 * 2. it cites exactly the one evidence id that code needs,
 * 3. that evidence exists in the deterministic result of this analysis, and
 * 4. the evidence value is semantically compatible with the claim (for
 *    example, "links partially analyzed" needs at least one unanalyzed link).
 *
 * An existing id alone does not establish a claim, which is why the evidence
 * is required to match the code and not just to exist. A single rejected
 * observation rejects the whole list, so a partial, possibly misleading
 * explanation is never shown.
 *
 * Unknown stays unknown: `FIRST_CONTACT` means there is no earlier local
 * observation of the sender, and says nothing about domain age. No catalog
 * entry asserts domain registration, reputation, SPF, DKIM, DMARC, link
 * verification or attachment content inspection.
 *
 * SECURITY: holds no email text and no model text. Templates are constants.
 */

import type { AnalysisCoverage } from './analysis-coverage.js';
import type { DeterministicEvidence } from './deterministic-verdict.js';
import { findRuleByLegacySignalCode } from './security-evidence/rule-registry.js';

export const COVERAGE_AUTHENTICATION_EVIDENCE_ID = 'coverage.authentication';
export const COVERAGE_LINKS_EVIDENCE_ID = 'coverage.links';
export const COVERAGE_ATTACHMENTS_EVIDENCE_ID = 'coverage.attachments';

interface ExplanationReason {
  readonly evidenceId: string;
  readonly template: string;
  readonly compatible?: (coverage: AnalysisCoverage) => boolean;
}

function signalReason(evidenceId: string, template: string): ExplanationReason {
  return { evidenceId, template };
}

export const EXPLANATION_REASONS = {
  AUTH_DMARC_FAIL: signalReason(
    'auth.dmarc_fail',
    'Um servidor receptor confiável registrou falha de DMARC para o domínio do remetente.'
  ),
  PUNYCODE_DOMAIN: signalReason('domain.punycode', 'O domínio do remetente usa codificação punycode (xn--).'),
  BRAND_LOOKALIKE: signalReason(
    'domain.brand_lookalike',
    'O domínio do remetente contém o nome de uma marca conhecida, mas não é um domínio oficial dela.'
  ),
  REPLY_TO_MISMATCH: signalReason(
    'sender.reply_to_mismatch',
    'O domínio de Reply-To é diferente do domínio do remetente.'
  ),
  LINK_SHORTENER: signalReason('link.shortener', 'Há um link encurtado que oculta o destino.'),
  IP_LITERAL_LINK: signalReason('link.ip_literal', 'Há um link que aponta para um endereço IP em vez de um domínio.'),
  LINK_TEXT_MISMATCH: signalReason(
    'link.text_mismatch',
    'O texto de um link mostra um destino diferente do destino real.'
  ),
  DANGEROUS_ATTACHMENT: signalReason(
    'attachment.dangerous_extension',
    'Há um anexo cujo nome tem uma extensão considerada perigosa.'
  ),
  URGENT_ACCOUNT_THREAT: signalReason(
    'content.urgent_account_threat',
    'O texto usa urgência ligada a ameaça sobre a conta.'
  ),
  CREDENTIAL_REQUEST: signalReason('content.credential_request', 'O texto solicita credenciais ou dados de acesso.'),
  UNEXPECTED_BILLING: signalReason('content.unexpected_billing', 'O texto trata de cobrança ou pagamento inesperado.'),
  ARTIFICIAL_URGENCY: signalReason('content.artificial_urgency', 'O texto usa linguagem genérica de urgência.'),
  FIRST_CONTACT: signalReason(
    'history.first_contact',
    'Primeiro contato: não há observação anterior deste remetente neste histórico local. Isso não indica a idade do domínio.'
  ),
  KNOWN_BLOCKED_SENDER: signalReason('history.known_blocked_sender', 'Você marcou este remetente como bloqueado.'),
  KNOWN_TRUSTED_SENDER: signalReason('history.known_trusted_sender', 'Você marcou este remetente como confiável.'),
  UNUSUAL_LINK_DOMAIN: signalReason(
    'history.unusual_link_domain',
    'Há um link para um domínio que este remetente não costuma usar.'
  ),
  UNUSUAL_ATTACHMENT_TYPE: signalReason(
    'history.unusual_attachment_type',
    'Há um tipo de anexo que este remetente não costuma enviar.'
  ),
  CREDENTIAL_IMPERSONATION: signalReason(
    'composite.credential_impersonation',
    'Pedido de credenciais combinado com sinais de falsificação de identidade.'
  ),
  AUTHENTICATION_UNVERIFIED: {
    evidenceId: COVERAGE_AUTHENTICATION_EVIDENCE_ID,
    template: 'A autenticação do remetente não pôde ser verificada nesta análise.',
    compatible: (coverage) => coverage.authentication === 'unverified',
  },
  LINKS_PARTIALLY_ANALYZED: {
    evidenceId: COVERAGE_LINKS_EVIDENCE_ID,
    template: 'Nem todos os links da mensagem puderam ser analisados.',
    compatible: (coverage) => coverage.links.analyzed < coverage.links.total,
  },
  ATTACHMENTS_NAME_ONLY: {
    evidenceId: COVERAGE_ATTACHMENTS_EVIDENCE_ID,
    template: 'Os anexos foram avaliados apenas pelo nome; o conteúdo não foi inspecionado.',
    compatible: (coverage) => coverage.attachments.total > 0,
  },
} as const satisfies Record<string, ExplanationReason>;

export type ExplanationReasonCode = keyof typeof EXPLANATION_REASONS;

export const EXPLANATION_REASON_CODES = Object.keys(EXPLANATION_REASONS) as readonly ExplanationReasonCode[];

/** Observation exactly as the model supplies it, before any check. */
export interface AiObservation {
  readonly reasonCode: string;
  readonly evidenceIds: readonly string[];
}

/** Observation that passed every check, with its application-rendered text. */
export interface GroundedObservation {
  readonly reasonCode: ExplanationReasonCode;
  readonly evidenceIds: readonly string[];
  readonly text: string;
}

export type GroundingFailureCode =
  | 'unknown_reason_code'
  | 'unknown_evidence'
  | 'incompatible_evidence'
  | 'duplicate_observation'
  | 'malformed';

export type GroundingResult =
  | { readonly success: true; readonly observations: readonly GroundedObservation[] }
  | { readonly success: false; readonly code: GroundingFailureCode };

export function isExplanationReasonCode(value: unknown): value is ExplanationReasonCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(EXPLANATION_REASONS, value);
}

/**
 * Evidence ids the model may cite for this analysis: the registry rule id of
 * each detected signal, plus the three coverage ids.
 */
export function availableEvidenceIds(evidence: DeterministicEvidence): string[] {
  const ids: string[] = [];
  if (Array.isArray(evidence.signals)) {
    for (const signal of evidence.signals) {
      const rule = typeof signal.code === 'string' ? findRuleByLegacySignalCode(signal.code) : undefined;
      if (rule && !ids.includes(rule.id)) {
        ids.push(rule.id);
      }
    }
  }
  ids.push(COVERAGE_AUTHENTICATION_EVIDENCE_ID, COVERAGE_LINKS_EVIDENCE_ID, COVERAGE_ATTACHMENTS_EVIDENCE_ID);
  return ids;
}

function isObservation(value: unknown): value is AiObservation {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.reasonCode === 'string' &&
    Array.isArray(candidate.evidenceIds) &&
    candidate.evidenceIds.every((id) => typeof id === 'string')
  );
}

function failure(code: GroundingFailureCode): GroundingResult {
  return { success: false, code };
}

/**
 * Resolves every observation against the deterministic evidence and renders
 * the trusted template. All-or-nothing: the first unsupported observation
 * fails the whole list.
 */
export function groundObservations(
  observations: readonly AiObservation[],
  evidence: DeterministicEvidence
): GroundingResult {
  if (!Array.isArray(observations)) return failure('malformed');
  const available = new Set(availableEvidenceIds(evidence));
  const grounded: GroundedObservation[] = [];
  const seen = new Set<string>();

  for (const observation of observations) {
    if (!isObservation(observation)) return failure('malformed');
    if (!isExplanationReasonCode(observation.reasonCode)) return failure('unknown_reason_code');
    const reason: ExplanationReason = EXPLANATION_REASONS[observation.reasonCode];

    if (observation.evidenceIds.length === 0) return failure('malformed');
    if (!observation.evidenceIds.every((id) => available.has(id))) return failure('unknown_evidence');
    if (observation.evidenceIds.length !== 1 || observation.evidenceIds[0] !== reason.evidenceId) {
      return failure('incompatible_evidence');
    }
    if (reason.compatible && !reason.compatible(evidence.coverage)) return failure('incompatible_evidence');
    if (seen.has(observation.reasonCode)) return failure('duplicate_observation');

    seen.add(observation.reasonCode);
    grounded.push({
      reasonCode: observation.reasonCode,
      evidenceIds: [reason.evidenceId],
      text: reason.template,
    });
  }

  return { success: true, observations: grounded };
}

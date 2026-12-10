/**
 * App-owned display texts for the security verdict (#93).
 *
 * Every label, status and fixed explanation shown by the popup and the
 * notifications comes from these tables. Nothing is translated by a model, and
 * no network call is made for it. A locale resolves to one complete table, so
 * a missing key is a compile error, not a blank label.
 *
 * Model text and email text never enter these tables. Detector labels, which
 * are written in Portuguese by the detector, are not translated here and are
 * shown as they are stored (see `localizeStoredText`).
 */

import type { AnalysisConfidence, AuthenticationCoverage, CoverageLevel } from './analysis-coverage.js';
import type { SecurityClassification } from './security-verdict.js';

export type DisplayLocale = 'pt' | 'en';

export function resolveDisplayLocale(uiLanguage: string | undefined): DisplayLocale {
  return typeof uiLanguage === 'string' && uiLanguage.toLowerCase().startsWith('pt') ? 'pt' : 'en';
}

export type AuthenticationFailureText = 'failed' | 'not_detected' | 'unknown';
export type SignalSeverityText = 'info' | 'low' | 'medium' | 'high' | 'critical';
export type SignalCategoryText =
  | 'auth'
  | 'domain'
  | 'sender'
  | 'link'
  | 'attachment'
  | 'content'
  | 'history'
  | 'composite';

export interface DisplayTexts {
  classification: Record<SecurityClassification, string>;
  analysisConfidence: Record<AnalysisConfidence, string>;
  coverageLevel: Record<CoverageLevel, string>;
  authentication: Record<AuthenticationCoverage, string>;
  authenticationFailure: Record<AuthenticationFailureText, string>;
  signalCategory: Record<SignalCategoryText, string>;
  signalSeverity: Record<SignalSeverityText, string>;
  notRecorded: string;
  noSignals: string;
  analysisConfidenceLabel: string;
  modelConfidenceLabel: string;
  unknownReason: string;
  unavailableExplanation: string;
  legacyText: string;
  verifiedExplanations: string;
  reasons: string;
  summaryHeading: string;
  rows: SecurityRowLabels;
}

export interface SecurityRowLabels {
  block: string;
  evidence: string;
  verdictClassification: string;
  riskScore: string;
  summary: string;
  origin: string;
  authentication: string;
  links: string;
  attachments: string;
  authenticationFailure: string;
  signals: string;
  coverage: string;
  historyRuns: string;
  unavailableVerdict: string;
}

export const DISPLAY_TEXTS: Record<DisplayLocale, DisplayTexts> = {
  pt: {
    classification: {
      trusted: 'Confiável',
      probably_safe: 'Provavelmente seguro',
      suspicious: 'Suspeito',
      possible_phishing: 'Possível phishing',
      spam: 'Spam',
      needs_manual_review: 'Precisa revisão manual',
    },
    analysisConfidence: { high: 'Alta', medium: 'Média', low: 'Baixa' },
    coverageLevel: { complete: 'Completa', partial: 'Parcial', unknown: 'Desconhecida' },
    authentication: { verified: 'Verificada', unverified: 'Não verificada' },
    authenticationFailure: {
      failed: 'Falha de autenticação detectada',
      not_detected: 'Nenhuma falha detectada',
      unknown: 'Desconhecido: autenticação não verificável',
    },
    signalCategory: {
      auth: 'Autenticação',
      domain: 'Domínio',
      sender: 'Remetente',
      link: 'Link',
      attachment: 'Anexo',
      content: 'Conteúdo',
      history: 'Histórico do remetente',
      composite: 'Combinado',
    },
    signalSeverity: { info: 'informativo', low: 'baixa', medium: 'média', high: 'alta', critical: 'crítica' },
    notRecorded: 'Não registrado no histórico',
    noSignals: 'Nenhum sinal detectado',
    analysisConfidenceLabel: 'Confiança da análise',
    modelConfidenceLabel: 'Autoavaliação do modelo (não calibrada)',
    unknownReason: 'Motivo não reconhecido: texto indisponível',
    unavailableExplanation: 'Explicação indisponível: o código não é reconhecido por esta versão.',
    legacyText: 'Texto de versão anterior, não verificado contra as evidências',
    verifiedExplanations: 'Explicações verificadas',
    reasons: 'Motivos',
    summaryHeading: 'Resumo',
    rows: {
      block: 'Análise de segurança',
      evidence: 'Evidências de segurança',
      verdictClassification: 'Classificação',
      riskScore: 'Score de risco',
      summary: 'Resumo',
      origin: 'Origem do texto',
      authentication: 'Autenticação',
      links: 'Links',
      attachments: 'Anexos',
      authenticationFailure: 'Falha de autenticação',
      signals: 'Sinais detectados',
      coverage: 'Cobertura da análise',
      historyRuns: 'Histórico de execuções',
      unavailableVerdict: 'Erro (segurança)',
    },
  },
  en: {
    classification: {
      trusted: 'Trusted',
      probably_safe: 'Probably safe',
      suspicious: 'Suspicious',
      possible_phishing: 'Possible phishing',
      spam: 'Spam',
      needs_manual_review: 'Needs manual review',
    },
    analysisConfidence: { high: 'High', medium: 'Medium', low: 'Low' },
    coverageLevel: { complete: 'Complete', partial: 'Partial', unknown: 'Unknown' },
    authentication: { verified: 'Verified', unverified: 'Not verified' },
    authenticationFailure: {
      failed: 'Authentication failure detected',
      not_detected: 'No failure detected',
      unknown: 'Unknown: authentication could not be verified',
    },
    signalCategory: {
      auth: 'Authentication',
      domain: 'Domain',
      sender: 'Sender',
      link: 'Link',
      attachment: 'Attachment',
      content: 'Content',
      history: 'Sender history',
      composite: 'Combined',
    },
    signalSeverity: { info: 'informational', low: 'low', medium: 'medium', high: 'high', critical: 'critical' },
    notRecorded: 'Not recorded in history',
    noSignals: 'No signal detected',
    analysisConfidenceLabel: 'Analysis confidence',
    modelConfidenceLabel: 'Model self-assessment (uncalibrated)',
    unknownReason: 'Unrecognized reason: text unavailable',
    unavailableExplanation: 'Explanation unavailable: this version does not recognize the code.',
    legacyText: 'Text from an earlier version, not verified against the evidence',
    verifiedExplanations: 'Verified explanations',
    reasons: 'Reasons',
    summaryHeading: 'Summary',
    rows: {
      block: 'Security analysis',
      evidence: 'Security evidence',
      verdictClassification: 'Classification',
      riskScore: 'Risk score',
      summary: 'Summary',
      origin: 'Text origin',
      authentication: 'Authentication',
      links: 'Links',
      attachments: 'Attachments',
      authenticationFailure: 'Authentication failure',
      signals: 'Signals detected',
      coverage: 'Analysis coverage',
      historyRuns: 'Run history',
      unavailableVerdict: 'Error (security)',
    },
  },
};

const FIXED_TEXT_EN: Readonly<Record<string, string>> = {
  'Remetente marcado como confiável pelo usuário, sem sinais de risco determinísticos.':
    'Sender marked as trusted by the user, with no deterministic risk signals.',
  'Nenhum sinal de risco determinístico relevante foi encontrado.':
    'No relevant deterministic risk signal was found.',
  'A análise não foi conclusiva; revise a mensagem manualmente.':
    'The analysis was inconclusive; review the message manually.',
  'Sinais determinísticos de risco foram encontrados; a mensagem merece atenção.':
    'Deterministic risk signals were found; the message deserves attention.',
  'Sinais determinísticos fortes indicam possível phishing.':
    'Strong deterministic signals indicate possible phishing.',
  'Os sinais indicam conteúdo típico de spam.': 'The signals indicate typical spam content.',
  'IA desativada nas configurações: veredito apenas determinístico.':
    'AI turned off in settings: deterministic verdict only.',
  'IA não consultada: conteúdo principal ausente ou incompleto.':
    'AI not consulted: primary content is absent or incomplete.',
  'IA indisponível: veredito apenas determinístico.': 'AI unavailable: deterministic verdict only.',
  'IA não respondeu no prazo: veredito apenas determinístico.':
    'AI did not respond in time: deterministic verdict only.',
  'Resposta da IA fora do contrato: veredito apenas determinístico.':
    'AI response outside the contract: deterministic verdict only.',
  'Explicação da IA não sustentada pelas evidências foi descartada: veredito apenas determinístico.':
    'An AI explanation not supported by the evidence was discarded: deterministic verdict only.',
  'Padrões de baixa severidade de injeção de prompt foram detectados; a análise prosseguiu com aviso.':
    'Low-severity prompt injection patterns were detected; the analysis continued with a warning.',
  'Autenticação do remetente não verificável.': 'Sender authentication could not be verified.',
  'Conteúdo principal ausente ou incompleto; revise a mensagem manualmente.':
    'Primary content is absent or incomplete; review the message manually.',
  'Classificação mantida pelos sinais determinísticos.': 'Classification kept by the deterministic signals.',
  'Classificação ajustada: confiança exige marca do usuário.':
    'Classification adjusted: trust requires a mark from the user.',
  'Classificação ajustada: remetente bloqueado não pode ser tratado como confiável.':
    'Classification adjusted: a blocked sender cannot be treated as trusted.',
  'Classificação ajustada: sinal crítico impede o veredito de confiança.':
    'Classification adjusted: a critical signal rules out a trusted verdict.',
  'Classificação ajustada: autenticação não verificável; sem marca do usuário, não há base para considerar a mensagem segura.':
    'Classification adjusted: authentication could not be verified; without a mark from the user, there is no basis to consider the message safe.',
  'Classificação ajustada: conteúdo principal ausente ou incompleto; revise a mensagem manualmente.':
    'Classification adjusted: primary content is absent or incomplete; review the message manually.',
};

const ADJUSTED_SCORE_PT = /^Classificação ajustada: os sinais determinísticos não sustentam o veredito \(score (\d{1,3})\)\.$/;

/**
 * Text of a stored summary or reason in the requested locale. Only the fixed
 * application texts are translated. Any other text (detector labels) is
 * returned unchanged, and the caller marks it as not translated.
 */
export function localizeStoredText(text: string, locale: DisplayLocale): string {
  if (locale === 'pt') return text;
  const fixed = FIXED_TEXT_EN[text];
  if (fixed !== undefined) return fixed;
  const adjusted = ADJUSTED_SCORE_PT.exec(text);
  if (adjusted) {
    return `Classification adjusted: the deterministic signals do not support the verdict (score ${adjusted[1]}).`;
  }
  return text;
}

/** True when `text` is one of the fixed application texts this module translates. */
export function isFixedApplicationText(text: string): boolean {
  return FIXED_TEXT_EN[text] !== undefined || ADJUSTED_SCORE_PT.test(text);
}

/**
 * Deterministic security signal detector — no AI, same pattern as
 * `prompt-injection-detector.ts`: each signal has a weight; matched
 * signals sum into a 0-100 riskScore. The AI layer (see
 * `src/infrastructure/prompts/security-verdict.prompt.ts`) only
 * explains these signals in natural language — it never invents the
 * score itself.
 *
 * SECURITY: never follows/fetches links, never opens attachments —
 * only inspects the strings already extracted elsewhere (link
 * text/href pairs, attachment file names).
 */

import type { DetectedSignal } from './security-verdict.js';
import {
  applyTrustFlags,
  resolveTrustScope,
  type SenderProfile,
  type TrustFlagIndex,
} from './sender-profile.js';
import { normalizeHostname } from './domain/normalize-domain.js';
import type { PublicSuffixLookup } from './domain/public-suffix.js';
import { assessAuthentication } from './authentication/index.js';
import { detectSocialEngineering } from './social-engineering/detector.js';
import {
  CREDENTIAL_REQUEST_CODE,
  composeCredentialImpersonation,
  correlateSignals,
  linkCorrelationKey,
  MESSAGE_CORRELATION_KEY,
  senderCorrelationKey,
  type KeyedSignal,
} from './security-evidence/correlation.js';

/**
 * Address-level trust marks for the sender of the analysed message. Resolved
 * with `resolveTrustScope`: an address mark can trust or block that single
 * address, and a domain-level block applies to it too.
 */
export interface AddressTrustInput {
  senderAddress: string;
  byAddress: TrustFlagIndex;
  byDomain: TrustFlagIndex;
}

export interface SecuritySignalInput {
  senderDomain: string;
  replyToDomain?: string;
  subject: string;
  body: string;
  links: readonly { text: string; href: string }[];
  attachmentNames: readonly string[];
  /** Raw `Authentication-Results` header values as received (may be empty). */
  authenticationResults?: readonly string[];
  /** `authserv-id`s of servers whose Authentication-Results may be trusted. */
  trustedAuthServIds?: readonly string[];
  /**
   * Address trust marks (see `AddressTrustInput`). When absent, signals and
   * score are computed exactly as before address-level trust existed.
   */
  addressTrust?: AddressTrustInput;
}

/** Below this score, the AI may not escalate to a phishing/suspicious verdict. */
export const ESCALATION_SCORE_FLOOR = 20;

/**
 * Registrable domain (eTLD+1) of a hostname, computed from the Public Suffix
 * List via `normalizeHostname`, using the `lookup` port supplied by the caller.
 * Returns the ASCII form. When no registrable domain exists (IP literal, bare
 * public suffix, single label), returns the normalized hostname itself.
 * Malformed input has no PSL boundary, so it is returned lowercased with empty
 * labels removed.
 */
export function registrableDomain(hostname: string, lookup: PublicSuffixLookup): string {
  const normalized = normalizeHostname(hostname, lookup);
  if (normalized.error) {
    return hostname
      .toLowerCase()
      .split('.')
      .filter((label) => label.length > 0)
      .join('.');
  }
  return normalized.registrableDomain ?? normalized.ascii;
}

/**
 * Common brand keywords checked for lookalike domains. A small,
 * hardcoded list for v1 — extensible later by the user's own
 * trusted-domain list (sub-projeto 3).
 */
export const KNOWN_BRANDS: ReadonlyArray<{ keyword: string; realDomains: readonly string[] }> = [
  { keyword: 'paypal', realDomains: ['paypal.com'] },
  { keyword: 'microsoft', realDomains: ['microsoft.com', 'live.com', 'outlook.com'] },
  { keyword: 'google', realDomains: ['google.com', 'gmail.com'] },
  { keyword: 'apple', realDomains: ['apple.com', 'icloud.com'] },
  { keyword: 'amazon', realDomains: ['amazon.com', 'amazon.com.br'] },
  { keyword: 'whatsapp', realDomains: ['whatsapp.com'] },
  { keyword: 'itau', realDomains: ['itau.com.br'] },
  { keyword: 'bradesco', realDomains: ['bradesco.com.br'] },
  { keyword: 'santander', realDomains: ['santander.com.br'] },
  { keyword: 'caixa', realDomains: ['caixa.gov.br'] },
  { keyword: 'nubank', realDomains: ['nubank.com.br'] },
  { keyword: 'bancodobrasil', realDomains: ['bb.com.br'] },
  { keyword: 'mercadolivre', realDomains: ['mercadolivre.com.br', 'mercadopago.com'] },
  { keyword: 'correios', realDomains: ['correios.com.br'] },
  { keyword: 'receita', realDomains: ['gov.br'] },
  { keyword: 'serasa', realDomains: ['serasa.com.br'] },
  { keyword: 'netflix', realDomains: ['netflix.com'] },
  { keyword: 'linkedin', realDomains: ['linkedin.com'] },
  { keyword: 'facebook', realDomains: ['facebook.com'] },
];

/** Known URL shorteners/redirectors — hiding a link's real destination is itself a mild signal. */
export const KNOWN_SHORTENERS = [
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'ow.ly', 'buff.ly', 'rebrand.ly',
];

/** Extensions considered dangerous when they're the final extension of an attachment name. */
export const DANGEROUS_EXTENSIONS = ['.exe', '.scr', '.js', '.vbs', '.bat', '.cmd', '.jar', '.ps1', '.msi'];

interface ContentPattern {
  regex: RegExp;
  weight: number;
  code: string;
  label: string;
}

/** Content patterns — Portuguese + English, same multi-language style as `prompt-injection-detector.ts`. */
export const CONTENT_PATTERNS: ContentPattern[] = [
  {
    regex: /\b(sua\s+conta\s+será\s+bloqueada|account\s+will\s+be\s+(suspended|blocked|locked))\b/i,
    weight: 20,
    code: 'urgent_account_threat',
    label: 'Ameaça de bloqueio de conta',
  },
  {
    regex: /\b(confirme\s+(sua\s+)?senha|informe\s+(seu\s+)?código|confirm\s+your\s+password|enter\s+your\s+(code|otp|pin))\b/i,
    weight: 30,
    code: 'credential_request',
    label: 'Pedido de senha/código',
  },
  {
    regex: /\b(pague\s+agora|regularize\s+seu\s+pagamento|boleto\s+vencido|pay\s+now|overdue\s+invoice)\b/i,
    weight: 15,
    code: 'unexpected_billing',
    label: 'Cobrança/boleto inesperado',
  },
  {
    regex: /\b(urgente|imediatamente|últim[ao]\s+chance|urgent|immediately|last\s+chance|act\s+now)\b/i,
    weight: 10,
    code: 'artificial_urgency',
    label: 'Urgência artificial',
  },
];

export function lastExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx === -1 ? '' : name.slice(idx).toLowerCase();
}

function hasDoubleExtension(name: string): boolean {
  const parts = name.toLowerCase().split('.');
  if (parts.length < 3) return false;
  const finalExt = `.${parts[parts.length - 1]}`;
  return DANGEROUS_EXTENSIONS.includes(finalExt);
}

function checkDomainLookalike(
  senderDomain: string,
  lookup: PublicSuffixLookup
): DetectedSignal | undefined {
  const domain = senderDomain.toLowerCase();
  if (!domain) return undefined;

  if (domain.includes('xn--')) {
    return {
      code: 'punycode_domain',
      label: 'Domínio usa punycode',
      severity: 'high',
      scoreImpact: 30,
      explanation: `O domínio "${domain}" usa codificação punycode, comum em ataques de homóglifo.`,
    };
  }

  const registrableLabel = registrableDomain(domain, lookup).split('.')[0];
  const labelTokens = registrableLabel.split('-');

  for (const brand of KNOWN_BRANDS) {
    const isRealDomain = brand.realDomains.some(
      (real) => domain === real || domain.endsWith(`.${real}`)
    );
    if (labelTokens.includes(brand.keyword) && !isRealDomain) {
      return {
        code: 'brand_lookalike',
        label: `Domínio imita a marca "${brand.keyword}"`,
        severity: 'medium',
        scoreImpact: 15,
        explanation: `O domínio "${domain}" contém "${brand.keyword}" mas não é um domínio oficial dessa marca.`,
      };
    }
  }

  return undefined;
}

function checkLink(link: { text: string; href: string }): DetectedSignal | undefined {
  let hrefDomain: string;
  try {
    hrefDomain = new URL(link.href).hostname.toLowerCase();
  } catch {
    return undefined; // not a parseable absolute URL (mailto:, relative path, etc.) — skip
  }

  if (KNOWN_SHORTENERS.includes(hrefDomain)) {
    return {
      code: 'link_shortener',
      label: 'Link usa encurtador conhecido',
      severity: 'medium',
      scoreImpact: 15,
      explanation: `O link usa o encurtador "${hrefDomain}", que esconde o destino real.`,
    };
  }

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hrefDomain)) {
    return {
      code: 'ip_literal_link',
      label: 'Link aponta para IP literal',
      severity: 'high',
      scoreImpact: 25,
      explanation: `O link aponta diretamente para o IP ${hrefDomain} em vez de um domínio.`,
    };
  }

  const textLooksLikeUrl = /^(https?:\/\/|www\.)?[\w-]+\.[a-z]{2,}/i.test(link.text.trim());
  if (textLooksLikeUrl) {
    const textDomainMatch = link.text.trim().match(/([\w-]+\.[a-z.]{2,})/i);
    const textDomain = textDomainMatch?.[1]?.toLowerCase();
    if (textDomain && textDomain !== hrefDomain && !hrefDomain.endsWith(`.${textDomain}`)) {
      return {
        code: 'link_text_mismatch',
        label: 'Texto do link diverge do destino real',
        severity: 'critical',
        scoreImpact: 30,
        explanation: `O link mostra "${textDomain}" mas aponta para "${hrefDomain}".`,
      };
    }
  }

  return undefined;
}

/** Why `constrainClassification` changed the AI's classification. */
export type ClassificationAdjustmentReason = 'escalation_unsupported' | 'trust_requires_user_mark';

/**
 * Keeps the AI from escalating or trusting a verdict the deterministic signals
 * do not support.
 *
 * - `trusted` is kept only when `signals` contains `known_trusted_sender`, the
 *   explicit mark of the user. Without it the verdict becomes `probably_safe`
 *   (`trust_requires_user_mark`), whatever the score is. Authentication results
 *   are not used as trust evidence: an attacker-controlled domain can pass
 *   SPF/DKIM aligned with its own From, so a pass proves control of the domain,
 *   not that the sender is safe.
 * - Below `ESCALATION_SCORE_FLOOR`, `suspicious` and `possible_phishing` are
 *   downgraded to `probably_safe` (`escalation_unsupported`).
 *
 * `signals` defaults to none, so a caller that does not pass it gets the
 * fail-closed behavior: `trusted` is always downgraded.
 */
export function constrainClassification<T extends string>(
  classification: T,
  riskScore: number,
  signals: readonly DetectedSignal[] = []
): {
  classification: T | 'probably_safe';
  adjusted: boolean;
  reason?: ClassificationAdjustmentReason;
} {
  if (classification === 'trusted') {
    const userTrusted = signals.some((signal) => signal.code === 'known_trusted_sender');
    if (!userTrusted) {
      return { classification: 'probably_safe', adjusted: true, reason: 'trust_requires_user_mark' };
    }
    return { classification, adjusted: false };
  }
  const escalating = classification === 'suspicious' || classification === 'possible_phishing';
  if (escalating && riskScore < ESCALATION_SCORE_FLOOR) {
    return { classification: 'probably_safe', adjusted: true, reason: 'escalation_unsupported' };
  }
  return { classification, adjusted: false };
}

/**
 * Resolves the hostname of each link's `href`, skipping unparseable
 * (relative/mailto) URLs — same tolerance as `checkLink`. Exported for
 * reuse when the security use case builds a `SenderObservation`
 * (`src/domain/sender-profile.ts`) from an analyzed email's links.
 */
export function extractLinkDomains(links: readonly { text: string; href: string }[]): string[] {
  const domains: string[] = [];
  for (const link of links) {
    try {
      domains.push(new URL(link.href).hostname.toLowerCase());
    } catch {
      // not a parseable absolute URL — skip, same as checkLink
    }
  }
  return domains;
}

/**
 * Registrable domain of a link's href host, used as the link correlation key.
 * Returns an empty string when the href is not a parseable absolute URL.
 */
function linkRegistrableDomain(href: string, lookup: PublicSuffixLookup): string {
  try {
    return registrableDomain(new URL(href).hostname.toLowerCase(), lookup);
  } catch {
    return '';
  }
}

/**
 * Raises `known_blocked_sender` to at least `high` when the sender address
 * is blocked. Adds the signal with the domain-block score impact (100) when
 * no such signal exists yet. An existing `critical` signal is left as is.
 */
function raiseBlockedSignal(signals: readonly DetectedSignal[]): DetectedSignal[] {
  const index = signals.findIndex((signal) => signal.code === 'known_blocked_sender');
  if (index === -1) {
    return [
      ...signals,
      {
        code: 'known_blocked_sender',
        label: 'Endereço bloqueado pelo usuário',
        severity: 'high',
        scoreImpact: 100,
        explanation: 'O endereço do remetente foi marcado como bloqueado pelo usuário.',
      },
    ];
  }
  const existing = signals[index];
  if (existing.severity === 'high' || existing.severity === 'critical') {
    return [...signals];
  }
  return signals.map((signal, i) => (i === index ? { ...signal, severity: 'high' } : signal));
}

/**
 * Applies the address-level trust of the sender to the detected signals.
 * A trusted address drops only the non-critical signals that
 * `applyTrustFlags` allows. The domain-level `known_trusted_sender` bonus is
 * never removed here, so domain trust still scores as before. A blocked
 * address is handled by `raiseBlockedSignal`. A domain-only mark never
 * changes the address scope.
 */
function applyAddressTrust(
  signals: readonly DetectedSignal[],
  addressTrust: AddressTrustInput
): DetectedSignal[] {
  const trust = resolveTrustScope(
    addressTrust.senderAddress,
    addressTrust.byAddress,
    addressTrust.byDomain
  );
  const kept = new Set(applyTrustFlags(signals, trust));
  const remaining = signals.filter(
    (signal) => signal.code === 'known_trusted_sender' || kept.has(signal)
  );
  if (trust.scope === 'address' && trust.blocked) {
    return raiseBlockedSignal(remaining);
  }
  return remaining;
}

/**
 * Runs all v1 signal checks and sums their weighted scoreImpact into a
 * 0-100 riskScore. Never fetches, follows, or executes anything —
 * operates purely on already-extracted strings.
 *
 * `senderProfile`, when provided (sub-projeto 3's local memory), adds
 * signals comparing this message against that sender's own history —
 * first contact, links/attachments unlike anything seen before, and
 * the user's own trusted/blocked marks. Absent profile is treated the
 * same as "first contact" (no history to compare against yet).
 *
 * `lookup` is the Public Suffix List port used to find registrable domains
 * for the brand-lookalike check.
 */
export function detectSecuritySignals(
  input: SecuritySignalInput,
  senderProfile: SenderProfile | undefined,
  lookup: PublicSuffixLookup
): {
  signals: DetectedSignal[];
  riskScore: number;
} {
  const keyed: KeyedSignal[] = [];
  const senderKey = senderCorrelationKey(registrableDomain(input.senderDomain, lookup));

  const domainSignal = checkDomainLookalike(input.senderDomain, lookup);
  if (domainSignal) {
    keyed.push({ signal: domainSignal, correlationKey: senderKey, occurrence: { source: 'sender', index: 0 } });
  }

  if (input.replyToDomain && input.replyToDomain !== input.senderDomain) {
    keyed.push({
      signal: {
        code: 'reply_to_mismatch',
        label: 'Divergência From × Reply-To',
        severity: 'medium',
        scoreImpact: 15,
        explanation: `O Reply-To (${input.replyToDomain}) é diferente do domínio do remetente (${input.senderDomain}).`,
      },
    });
  }

  input.links.forEach((link, index) => {
    const linkSignal = checkLink(link);
    if (linkSignal) {
      keyed.push({
        signal: linkSignal,
        correlationKey: linkCorrelationKey(linkRegistrableDomain(link.href, lookup)),
        occurrence: { source: 'link', index },
      });
    }
  });

  input.attachmentNames.forEach((name, index) => {
    if (hasDoubleExtension(name) || DANGEROUS_EXTENSIONS.includes(lastExtension(name))) {
      keyed.push({
        signal: {
          code: 'dangerous_attachment',
          label: 'Anexo com extensão perigosa',
          severity: 'critical',
          scoreImpact: 30,
          explanation: `O anexo "${name}" tem uma extensão associada a risco de malware.`,
        },
        correlationKey: senderKey,
        occurrence: { source: 'attachment', index },
      });
    }
  });

  const authentication = assessAuthentication({
    authenticationResults: input.authenticationResults ?? [],
    trustedAuthServIds: input.trustedAuthServIds ?? [],
    fromDomain: input.senderDomain,
    lookup,
  });
  if (authentication.dmarc.outcome === 'fail') {
    keyed.push({
      signal: {
        code: 'auth_dmarc_fail',
        label: 'DMARC falhou no servidor confiável',
        severity: 'high',
        scoreImpact: 25,
        explanation:
          'O servidor confiável registrou dmarc=fail: nenhum mecanismo autenticou o domínio visível do remetente.',
      },
      correlationKey: senderKey,
      occurrence: { source: 'sender', index: 0 },
    });
  }

  const textToScan = `${input.subject}\n${input.body}`;
  for (const pattern of CONTENT_PATTERNS) {
    if (pattern.regex.test(textToScan)) {
      keyed.push({
        signal: {
          code: pattern.code,
          label: pattern.label,
          severity: pattern.weight >= 25 ? 'high' : pattern.weight >= 15 ? 'medium' : 'low',
          scoreImpact: pattern.weight,
          explanation: pattern.label,
        },
        correlationKey: MESSAGE_CORRELATION_KEY,
        occurrence: { source: 'message', index: 0 },
      });
    }
  }

  if (!senderProfile) {
    keyed.push({
      signal: {
        code: 'first_contact',
        label: 'Primeiro contato deste remetente',
        severity: 'info',
        scoreImpact: 5,
        explanation: `Este é o primeiro e-mail registrado do domínio "${input.senderDomain}".`,
      },
    });
  } else {
    if (senderProfile.userMarkedBlocked) {
      keyed.push({
        signal: {
          code: 'known_blocked_sender',
          label: 'Remetente bloqueado pelo usuário',
          severity: 'critical',
          scoreImpact: 100,
          explanation: `O domínio "${senderProfile.domain}" foi marcado como bloqueado pelo usuário.`,
        },
      });
    }

    if (senderProfile.userMarkedTrusted) {
      keyed.push({
        signal: {
          code: 'known_trusted_sender',
          label: 'Remetente confiável marcado pelo usuário',
          severity: 'info',
          scoreImpact: -40,
          explanation: `O domínio "${senderProfile.domain}" foi marcado como confiável pelo usuário.`,
        },
      });
    }

    if (senderProfile.messageCount >= 3) {
      const linkDomains = extractLinkDomains(input.links);
      const unusualLinkDomain = linkDomains.find((d) => !senderProfile.usualLinkDomains.includes(d));
      if (unusualLinkDomain) {
        keyed.push({
          signal: {
            code: 'unusual_link_domain',
            label: 'Link fora do padrão usual deste remetente',
            severity: 'medium',
            scoreImpact: 15,
            explanation: `O link aponta para "${unusualLinkDomain}", que este remetente nunca usou antes.`,
          },
        });
      }

      const unusualAttachmentType = input.attachmentNames
        .map((name) => lastExtension(name))
        .find((ext) => ext && !senderProfile.usualAttachmentTypes.includes(ext));
      if (unusualAttachmentType) {
        keyed.push({
          signal: {
            code: 'unusual_attachment_type',
            label: 'Anexo de tipo incomum para este remetente',
            severity: 'medium',
            scoreImpact: 15,
            explanation: `O anexo tem extensão "${unusualAttachmentType}", que este remetente nunca enviou antes.`,
          },
        });
      }
    }
  }

  const correlated = correlateSignals(keyed);
  const credentialEvidence =
    correlated.some((item) => item.signal.code === CREDENTIAL_REQUEST_CODE) ||
    detectSocialEngineering({
      subject: input.subject,
      body: input.body,
      linkCount: input.links.length,
    }).signals.some((signal) => signal.group === 'credential_request');
  const composite = composeCredentialImpersonation({ correlated, credentialEvidence });
  const signals = composite
    ? [...correlated.map((item) => item.signal), composite.signal]
    : correlated.map((item) => item.signal);

  const finalSignals = input.addressTrust
    ? applyAddressTrust(signals, input.addressTrust)
    : signals;

  const riskScore = Math.max(
    0,
    Math.min(
      100,
      finalSignals.reduce((sum, s) => sum + s.scoreImpact, 0)
    )
  );

  return { signals: finalSignals, riskScore };
}

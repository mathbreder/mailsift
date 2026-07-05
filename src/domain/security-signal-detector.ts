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

export interface SecuritySignalInput {
  senderDomain: string;
  replyToDomain?: string;
  subject: string;
  body: string;
  links: readonly { text: string; href: string }[];
  attachmentNames: readonly string[];
}

/**
 * Common brand keywords checked for lookalike domains. A small,
 * hardcoded list for v1 — extensible later by the user's own
 * trusted-domain list (sub-projeto 3).
 */
const KNOWN_BRANDS: ReadonlyArray<{ keyword: string; realDomains: readonly string[] }> = [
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
const KNOWN_SHORTENERS = [
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'ow.ly', 'buff.ly', 'rebrand.ly',
];

/** Extensions considered dangerous when they're the final extension of an attachment name. */
const DANGEROUS_EXTENSIONS = ['.exe', '.scr', '.js', '.vbs', '.bat', '.cmd', '.jar', '.ps1', '.msi'];

interface ContentPattern {
  regex: RegExp;
  weight: number;
  code: string;
  label: string;
}

/** Content patterns — Portuguese + English, same multi-language style as `prompt-injection-detector.ts`. */
const CONTENT_PATTERNS: ContentPattern[] = [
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

function lastExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx === -1 ? '' : name.slice(idx).toLowerCase();
}

function hasDoubleExtension(name: string): boolean {
  const parts = name.toLowerCase().split('.');
  if (parts.length < 3) return false;
  const finalExt = `.${parts[parts.length - 1]}`;
  return DANGEROUS_EXTENSIONS.includes(finalExt);
}

function checkDomainLookalike(senderDomain: string): DetectedSignal | undefined {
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

  for (const brand of KNOWN_BRANDS) {
    const isRealDomain = brand.realDomains.some(
      (real) => domain === real || domain.endsWith(`.${real}`)
    );
    if (domain.includes(brand.keyword) && !isRealDomain) {
      return {
        code: 'brand_lookalike',
        label: `Domínio imita a marca "${brand.keyword}"`,
        severity: 'critical',
        scoreImpact: 35,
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

/**
 * Runs all v1 signal checks and sums their weighted scoreImpact into a
 * 0-100 riskScore. Never fetches, follows, or executes anything —
 * operates purely on already-extracted strings.
 */
export function detectSecuritySignals(input: SecuritySignalInput): {
  signals: DetectedSignal[];
  riskScore: number;
} {
  const signals: DetectedSignal[] = [];

  const domainSignal = checkDomainLookalike(input.senderDomain);
  if (domainSignal) signals.push(domainSignal);

  if (input.replyToDomain && input.replyToDomain !== input.senderDomain) {
    signals.push({
      code: 'reply_to_mismatch',
      label: 'Divergência From × Reply-To',
      severity: 'medium',
      scoreImpact: 15,
      explanation: `O Reply-To (${input.replyToDomain}) é diferente do domínio do remetente (${input.senderDomain}).`,
    });
  }

  for (const link of input.links) {
    const linkSignal = checkLink(link);
    if (linkSignal) signals.push(linkSignal);
  }

  for (const name of input.attachmentNames) {
    if (hasDoubleExtension(name) || DANGEROUS_EXTENSIONS.includes(lastExtension(name))) {
      signals.push({
        code: 'dangerous_attachment',
        label: 'Anexo com extensão perigosa',
        severity: 'critical',
        scoreImpact: 30,
        explanation: `O anexo "${name}" tem uma extensão associada a risco de malware.`,
      });
    }
  }

  const textToScan = `${input.subject}\n${input.body}`;
  for (const pattern of CONTENT_PATTERNS) {
    if (pattern.regex.test(textToScan)) {
      signals.push({
        code: pattern.code,
        label: pattern.label,
        severity: pattern.weight >= 25 ? 'high' : pattern.weight >= 15 ? 'medium' : 'low',
        scoreImpact: pattern.weight,
        explanation: pattern.label,
      });
    }
  }

  const riskScore = Math.min(
    100,
    signals.reduce((sum, s) => sum + s.scoreImpact, 0)
  );

  return { signals, riskScore };
}

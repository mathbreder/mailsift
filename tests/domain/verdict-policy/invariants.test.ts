import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { buildAnalysisCoverage } from '../../../src/domain/analysis-coverage';
import {
  constrainClassification,
  detectSecuritySignals,
} from '../../../src/domain/security-signal-detector';
import { reconcileSuggestedAction } from '../../../src/domain/suggested-action';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';
import { denyNetwork } from '../../support/deny-network';

denyNetwork();

const FORBIDDEN =
  /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bsendBeacon\b|\bEventSource\b|\bnode:(?:http|https|net|tls|dns|dgram)\b|\bconsole\.|\bbrowser\.storage\b|\blocalStorage\b/;

const DOMAIN_DIR = resolve(fileURLToPath(new URL('../../../src/domain', import.meta.url)));

const CHANGED_MODULES = [
  'analysis-coverage.ts',
  'deterministic-verdict.ts',
  'security-signal-detector.ts',
  'security-verdict.ts',
  'suggested-action.ts',
];

const APPLICATION_DIR = resolve(fileURLToPath(new URL('../../../src/application', import.meta.url)));

const CHANGED_APPLICATION_MODULES = [
  'analyze-email-security.use-case.ts',
  'passive-analysis-pipeline.ts',
];

describe('privacy and offline invariants for the MS-16 verdict policy', () => {
  it('the changed domain modules contain no network, console, browser.storage or localStorage calls', () => {
    const offending = CHANGED_MODULES.filter((name) =>
      FORBIDDEN.test(readFileSync(join(DOMAIN_DIR, name), 'utf8'))
    );
    expect(offending).toEqual([]);
  });

  it('the changed passive and verdict application modules contain no network, console or storage calls', () => {
    const offending = CHANGED_APPLICATION_MODULES.filter((name) =>
      FORBIDDEN.test(readFileSync(join(APPLICATION_DIR, name), 'utf8'))
    );
    expect(offending).toEqual([]);
  });

  it('the policy runs without touching fetch', () => {
    const spy = vi.fn();
    const original = globalThis.fetch;
    globalThis.fetch = spy as unknown as typeof globalThis.fetch;
    try {
      const { signals, riskScore, coverage } = detectSecuritySignals(
        {
          senderDomain: 'example.com',
          subject: 'Relatório sintético',
          body: 'Sua conta será bloqueada. Confirme sua senha.',
          links: [{ text: 'www.example.net', href: 'https://example.org/relatorio' }],
          attachmentNames: ['relatorio.exe'],
        },
        undefined,
        lookupPublicSuffix
      );
      constrainClassification('trusted', riskScore, signals, coverage);
      reconcileSuggestedAction('ignore', 'possible_phishing');
      expect(spy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });

  it('does not echo input text in the coverage or the constrained classification', () => {
    const marker = 'MARCADOR-SINTETICO-MS16';
    const { signals, coverage } = detectSecuritySignals(
      {
        senderDomain: 'example.com',
        subject: marker,
        body: `${marker} Confirme sua senha.`,
        links: [{ text: marker, href: `https://example.org/${marker}` }],
        attachmentNames: [`${marker}.exe`],
      },
      undefined,
      lookupPublicSuffix
    );
    const serialized = JSON.stringify({
      coverage,
      classification: constrainClassification('trusted', 0, signals, coverage),
    });
    expect(serialized).not.toContain(marker);
  });

  it('builds coverage from counts only', () => {
    const coverage = buildAnalysisCoverage({
      authenticationVerified: false,
      linkTotal: 3,
      linkAnalyzed: 2,
      attachmentTotal: 1,
      attachmentInspected: 1,
    });
    expect(Object.values(coverage.links).every((value) => typeof value === 'number')).toBe(true);
    expect(Object.values(coverage.attachments).every((value) => typeof value === 'number')).toBe(true);
  });
});

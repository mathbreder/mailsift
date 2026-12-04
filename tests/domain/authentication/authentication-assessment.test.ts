import { describe, expect, it } from 'vitest';
import { assessAuthentication, type AuthenticationAssessmentInput } from '../../../src/domain/authentication';
import type { PublicSuffixLookup } from '../../../src/domain/domain/public-suffix';
import { validateSecurityEvidence } from '../../../src/domain/security-evidence/evidence-validator';

const lookup: PublicSuffixLookup = (hostname) => {
  const labels = hostname.split('.');
  if (labels.length < 2) return { publicSuffix: null, registrableDomain: null };
  return {
    publicSuffix: labels[labels.length - 1] ?? null,
    registrableDomain: labels.slice(-2).join('.'),
  };
};

const TRUSTED = 'mx.receiver.example';
const ATTACKER = 'mx.attacker.example';
const FROM = 'example.test';

/**
 * Builds a mailbox at runtime from a synthetic domain so no address literal
 * appears in the fixtures.
 */
function mailbox(domain: string): string {
  return ['bounce', domain].join('@');
}

function run(
  headers: readonly unknown[] | null | undefined,
  overrides: Partial<AuthenticationAssessmentInput> = {}
) {
  return assessAuthentication({
    authenticationResults: headers,
    trustedAuthServIds: [TRUSTED],
    fromDomain: FROM,
    lookup,
    ...overrides,
  });
}

describe('assessAuthentication: trust selection', () => {
  it('uses the trusted header and reports a passing DMARC as not_detected', () => {
    const result = run([
      `${TRUSTED}; spf=pass smtp.mailfrom=${mailbox(FROM)}; dkim=pass header.d=example.test; dmarc=pass header.from=example.test`,
    ]);

    expect(result.trust).toEqual({ trustedHeaderFound: true, authServId: TRUSTED });
    expect(result.dmarc.outcome).toBe('pass');
    expect(result.evidence.status).toBe('not_detected');
    expect(result.alignedPass).toBe(true);
  });

  it('reports every mechanism as unknown when no trusted authserv-id is configured', () => {
    const result = run([`${TRUSTED}; dmarc=fail header.from=example.test`], {
      trustedAuthServIds: [],
    });

    expect(result.trust).toEqual({
      trustedHeaderFound: false,
      unknownReason: 'no_trusted_authserv_configured',
    });
    expect(result.dmarc).toMatchObject({ outcome: 'unknown', unknownReason: 'no_trusted_authserv_configured' });
    expect(result.evidence.status).toBe('unknown');
    expect(result.evidence.detectionConfidence).toBe('unknown');
  });

  it('treats a header from an untrusted server as absent: unknown, never detected or not_detected', () => {
    const result = run([`${ATTACKER}; dmarc=fail header.from=example.test`]);

    expect(result.trust).toEqual({ trustedHeaderFound: false, unknownReason: 'no_trusted_header' });
    expect(result.evidence.status).toBe('unknown');
  });

  it('ignores an injected header above the trusted one', () => {
    const result = run([
      `${ATTACKER}; dmarc=pass header.from=example.test`,
      `${TRUSTED}; dmarc=fail header.from=example.test`,
    ]);

    expect(result.trust).toMatchObject({ trustedHeaderFound: true, authServId: TRUSTED });
    expect(result.dmarc.outcome).toBe('fail');
    expect(result.evidence.status).toBe('detected');
  });

  it('uses only the topmost trusted header', () => {
    const result = run([
      `${TRUSTED}; dmarc=pass header.from=example.test`,
      `${TRUSTED}; dmarc=fail header.from=example.test`,
    ]);

    expect(result.dmarc.outcome).toBe('pass');
    expect(result.evidence.status).toBe('not_detected');
  });

  it('matches the configured authserv-id case-insensitively', () => {
    const result = run([`MX.Receiver.Example; dmarc=fail header.from=example.test`], {
      trustedAuthServIds: ['  mx.RECEIVER.example '],
    });

    expect(result.trust).toMatchObject({ trustedHeaderFound: true });
    expect(result.evidence.status).toBe('detected');
  });

  it('reports a trusted header without a DMARC result as unknown, not not_detected', () => {
    const result = run([`${TRUSTED}; spf=pass smtp.mailfrom=${mailbox(FROM)}`]);

    expect(result.dmarc).toEqual({
      mechanism: 'dmarc',
      outcome: 'unknown',
      unknownReason: 'method_missing',
    });
    expect(result.evidence.status).toBe('unknown');
  });
});

describe('assessAuthentication: DMARC outcomes and evidence', () => {
  it('reports dmarc=fail as detected with the calibrated rule metadata', () => {
    const result = run([`${TRUSTED}; dmarc=fail header.from=example.test`]);

    expect(result.evidence).toEqual({
      schemaVersion: 1,
      ruleId: 'auth.dmarc_fail',
      ruleVersion: 1,
      status: 'detected',
      detectionConfidence: 'high',
      phishingConfidence: 'medium',
      falsePositiveRisk: 'medium',
      references: ['RFC 7489 (DMARC)', 'RFC 8601 (Authentication-Results header)'],
      legacySignalCode: 'auth_dmarc_fail',
    });
    expect(validateSecurityEvidence(result.evidence).success).toBe(true);
  });

  it('reports dmarc=none as not_detected, because no policy asserts a failure', () => {
    const result = run([`${TRUSTED}; dmarc=none header.from=example.test`]);

    expect(result.dmarc.outcome).toBe('none');
    expect(result.evidence.status).toBe('not_detected');
  });

  it.each(['temperror', 'permerror'])('reports dmarc=%s as unknown, never as a failure', (keyword) => {
    const result = run([`${TRUSTED}; dmarc=${keyword} header.from=example.test`]);

    expect(result.dmarc).toMatchObject({ outcome: 'unknown', unknownReason: 'evaluation_error' });
    expect(result.evidence.status).toBe('unknown');
  });

  it('treats an unrecognized policy keyword as unknown', () => {
    const result = run([`${TRUSTED}; dmarc=policy header.from=example.test`]);

    expect(result.dmarc).toMatchObject({ outcome: 'unknown', unknownReason: 'unrecognized_result' });
    expect(result.evidence.status).toBe('unknown');
  });

  it('rejects a DMARC result whose header.from belongs to another domain', () => {
    const result = run([`${TRUSTED}; dmarc=fail header.from=other.example.org`]);

    expect(result.dmarc).toMatchObject({
      outcome: 'unknown',
      unknownReason: 'dmarc_header_from_mismatch',
    });
    expect(result.evidence.status).toBe('unknown');
  });

  it('rejects a DMARC result whose header.from is malformed', () => {
    const result = run([`${TRUSTED}; dmarc=pass header.from="exa/mple.test"`]);

    expect(result.dmarc.unknownReason).toBe('dmarc_header_from_mismatch');
    expect(result.evidence.status).toBe('unknown');
  });

  it('accepts a DMARC result without header.from, since the visible From is the same message', () => {
    const result = run([`${TRUSTED}; dmarc=fail`]);

    expect(result.dmarc.outcome).toBe('fail');
    expect(result.evidence.status).toBe('detected');
  });

  it('reports unknown when the visible From domain is invalid, even for a passing DMARC', () => {
    const passing = [`${TRUSTED}; dmarc=pass header.from=example.test`];

    for (const fromDomain of ['not a domain', '', null, undefined]) {
      const result = run(passing, { fromDomain });
      expect(result.dmarc).toMatchObject({ outcome: 'unknown', unknownReason: 'invalid_from_domain' });
      expect(result.evidence.status).toBe('unknown');
    }
  });
});

describe('assessAuthentication: DKIM signatures', () => {
  it('keeps every signature, reports each alignment, and aligns a pass on the From domain', () => {
    const result = run([
      `${TRUSTED}; dkim=fail header.d=other.example.org; dkim=pass header.d=example.test; dmarc=pass header.from=example.test`,
    ]);

    expect(result.dkim).toHaveLength(2);
    expect(result.dkim[0]).toMatchObject({ outcome: 'fail', alignment: 'misaligned', identityDomain: 'other.example.org' });
    expect(result.dkim[1]).toMatchObject({ outcome: 'pass', alignment: 'aligned', identityDomain: 'example.test' });
    expect(result.alignedPass).toBe(true);
  });

  it('aligns a passing signature from a relaxed subdomain', () => {
    const result = run([`${TRUSTED}; dkim=pass header.d=mail.example.test`]);

    expect(result.dkim[0]).toMatchObject({ outcome: 'pass', alignment: 'aligned' });
  });

  it('reports a passing signature without header.d as unknown alignment', () => {
    const result = run([`${TRUSTED}; dkim=pass`]);

    expect(result.dkim[0]).toEqual({ mechanism: 'dkim', outcome: 'pass', alignment: 'unknown', identityDomain: undefined });
    expect(result.alignedPass).toBe(false);
  });

  it('reports dkim=none as a result, not as unknown', () => {
    const result = run([`${TRUSTED}; dkim=none`]);

    expect(result.dkim[0]).toMatchObject({ outcome: 'none' });
    expect(result.dkim[0]?.unknownReason).toBeUndefined();
  });

  it('treats a DKIM policy keyword as unknown', () => {
    const result = run([`${TRUSTED}; dkim=policy header.d=example.test`]);

    expect(result.dkim[0]).toMatchObject({ outcome: 'unknown', unknownReason: 'unrecognized_result' });
  });

  it('reports a missing DKIM result as a single unknown entry', () => {
    const result = run([`${TRUSTED}; spf=pass`]);

    expect(result.dkim).toEqual([{ mechanism: 'dkim', outcome: 'unknown', unknownReason: 'method_missing' }]);
  });
});

describe('assessAuthentication: SPF identity and alignment', () => {
  it('reports a passing SPF from a different organizational domain as misaligned', () => {
    const result = run([`${TRUSTED}; spf=pass smtp.mailfrom=${mailbox('forwarder.example.org')}`]);

    expect(result.spf).toMatchObject({
      outcome: 'pass',
      alignment: 'misaligned',
      identityDomain: 'forwarder.example.org',
    });
    expect(result.alignedPass).toBe(false);
  });

  it('maps softfail and neutral to their own outcomes', () => {
    expect(run([`${TRUSTED}; spf=softfail smtp.mailfrom=${mailbox(FROM)}`]).spf.outcome).toBe('softfail');
    expect(run([`${TRUSTED}; spf=neutral smtp.mailfrom=${mailbox(FROM)}`]).spf.outcome).toBe('none');
  });

  it('falls back to smtp.helo for the null sender', () => {
    const result = run([`${TRUSTED}; spf=pass smtp.mailfrom=<> smtp.helo=mx.example.test`]);

    expect(result.spf).toMatchObject({ outcome: 'pass', alignment: 'aligned', identityDomain: 'mx.example.test' });
  });

  it('reports unknown alignment when no SPF identity is present', () => {
    const result = run([`${TRUSTED}; spf=pass`]);

    expect(result.spf).toMatchObject({ outcome: 'pass', alignment: 'unknown' });
    expect(result.spf.identityDomain).toBeUndefined();
  });
});

describe('assessAuthentication: forwarding', () => {
  const forwardedPass = [
    `${TRUSTED}; spf=pass smtp.mailfrom=${mailbox('forwarder.example.org')}; ` +
      'dkim=pass header.d=example.test; dmarc=pass header.from=example.test',
  ];

  it('keeps a forwarded message with a misaligned SPF as not_detected when DKIM aligns', () => {
    const result = run(forwardedPass, { forwarded: true });

    expect(result.spf.alignment).toBe('misaligned');
    expect(result.alignedPass).toBe(true);
    expect(result.evidence.status).toBe('not_detected');
    expect(result.evidence.phishingConfidence).toBe('low');
    expect(result.evidence.falsePositiveRisk).toBe('high');
  });

  it('keeps a forwarded DMARC fail detected, but with low phishing confidence', () => {
    const result = run([`${TRUSTED}; dmarc=fail header.from=example.test`], { forwarded: true });

    expect(result.evidence).toMatchObject({
      status: 'detected',
      detectionConfidence: 'high',
      phishingConfidence: 'low',
      falsePositiveRisk: 'high',
    });
  });

  it('does not treat a misaligned SPF failure alone as evidence', () => {
    const withoutDmarc = run([`${TRUSTED}; spf=fail smtp.mailfrom=${mailbox('forwarder.example.org')}`], {
      forwarded: true,
    });
    expect(withoutDmarc.spf).toMatchObject({ outcome: 'fail', alignment: 'misaligned' });
    expect(withoutDmarc.evidence.status).toBe('unknown');

    const withPassingDmarc = run(
      [`${TRUSTED}; spf=fail smtp.mailfrom=${mailbox('forwarder.example.org')}; dmarc=none`],
      { forwarded: true }
    );
    expect(withPassingDmarc.evidence.status).toBe('not_detected');
  });
});

describe('assessAuthentication: ARC is context only', () => {
  it('reports ARC presence without making an unknown result known', () => {
    const result = run([`${ATTACKER}; dmarc=pass header.from=example.test`], { arcPresent: true });

    expect(result.arc).toEqual({ present: true });
    expect(result.trust.trustedHeaderFound).toBe(false);
    expect(result.evidence.status).toBe('unknown');
  });

  it('does not change the evidence when ARC is present', () => {
    const headers = [`${TRUSTED}; dmarc=fail header.from=example.test`];

    expect(run(headers, { arcPresent: true }).evidence).toEqual(run(headers, { arcPresent: false }).evidence);
  });
});

describe('assessAuthentication: malformed and oversized input', () => {
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string instead of an array', `${TRUSTED}; dmarc=fail`],
  ])('treats %s as no headers without throwing', (_label, headers) => {
    const result = run(headers as readonly unknown[] | null | undefined);

    expect(result.trust).toEqual({ trustedHeaderFound: false, unknownReason: 'no_trusted_header' });
    expect(result.evidence.status).toBe('unknown');
  });

  it('ignores non-string values and headers without a valid authserv-id', () => {
    const result = run([42, null, `; dmarc=pass header.from=example.test`, `${TRUSTED}; dmarc=pass`]);

    expect(result.trust).toMatchObject({ trustedHeaderFound: true });
    expect(result.dmarc.outcome).toBe('pass');
  });

  it('treats a malformed DMARC method with an empty result as missing', () => {
    const result = run([`${TRUSTED}; dmarc=`]);

    expect(result.dmarc).toEqual({ mechanism: 'dmarc', outcome: 'unknown', unknownReason: 'method_missing' });
  });

  it('does not read a DMARC result beyond the header length limit', () => {
    const padding = 'x'.repeat(5000);
    const result = run([`${TRUSTED}; ${padding}; dmarc=fail header.from=example.test`]);

    expect(result.dmarc.unknownReason).toBe('method_missing');
    expect(result.evidence.status).toBe('unknown');
  });

  it('ignores trusted identifiers beyond the configured limit', () => {
    const ids = Array.from({ length: 40 }, (_unused, index) => `mx${index}.example.test`);
    ids.push(TRUSTED);

    const result = run([`${TRUSTED}; dmarc=fail header.from=example.test`], { trustedAuthServIds: ids });

    expect(result.trust).toEqual({ trustedHeaderFound: false, unknownReason: 'no_trusted_header' });
  });

  it('treats blank trusted identifiers as no configuration', () => {
    const result = run([`${TRUSTED}; dmarc=fail header.from=example.test`], {
      trustedAuthServIds: ['', '   '],
    });

    expect(result.trust).toEqual({
      trustedHeaderFound: false,
      unknownReason: 'no_trusted_authserv_configured',
    });
  });
});

import { describe, expect, it } from 'vitest';
import {
  detectSecuritySignals,
  type SecuritySignalInput,
} from '../../src/domain/security-signal-detector';
import { lookupPublicSuffix } from '../../src/infrastructure/domain/psl-source';

const TRUSTED = 'mx.trusted.example';
const UNTRUSTED = 'mx.untrusted.example';
const FROM = 'example.test';

const BASE_INPUT: SecuritySignalInput = {
  senderDomain: FROM,
  subject: 'Reunião',
  body: 'Segue a pauta.',
  links: [],
  attachmentNames: [],
};

function detect(overrides: Partial<SecuritySignalInput>) {
  return detectSecuritySignals({ ...BASE_INPUT, ...overrides }, undefined, lookupPublicSuffix);
}

function dmarcSignals(signals: readonly { code: string }[]) {
  return signals.filter((signal) => signal.code === 'auth_dmarc_fail');
}

describe('auth_dmarc_fail signal', () => {
  it('is emitted with high severity and score 25 when the trusted server records dmarc=fail for the From domain', () => {
    const { signals, riskScore } = detect({
      authenticationResults: [`${TRUSTED}; spf=fail; dmarc=fail header.from=${FROM}`],
      trustedAuthServIds: [TRUSTED],
    });

    const [signal] = dmarcSignals(signals);
    expect(signal).toBeDefined();
    expect(signal.severity).toBe('high');
    expect(signal.scoreImpact).toBe(25);
    expect(signal.label).toBe('DMARC falhou no servidor confiável');
    expect(riskScore).toBeGreaterThanOrEqual(25);
  });

  it('is emitted when the DMARC result has no header.from', () => {
    const { signals } = detect({
      authenticationResults: [`${TRUSTED}; dmarc=fail`],
      trustedAuthServIds: [TRUSTED],
    });

    expect(dmarcSignals(signals)).toHaveLength(1);
  });

  it('is not emitted when the trusted server records dmarc=pass', () => {
    const { signals } = detect({
      authenticationResults: [`${TRUSTED}; dmarc=pass header.from=${FROM}`],
      trustedAuthServIds: [TRUSTED],
    });

    expect(dmarcSignals(signals)).toHaveLength(0);
  });

  it('is not emitted when the dmarc=fail header comes from an untrusted authserv-id', () => {
    const { signals } = detect({
      authenticationResults: [`${UNTRUSTED}; dmarc=fail header.from=${FROM}`],
      trustedAuthServIds: [TRUSTED],
    });

    expect(dmarcSignals(signals)).toHaveLength(0);
  });

  it('is not emitted when no authserv-id is configured', () => {
    const { signals } = detect({
      authenticationResults: [`${TRUSTED}; dmarc=fail header.from=${FROM}`],
      trustedAuthServIds: [],
    });

    expect(dmarcSignals(signals)).toHaveLength(0);
  });

  it('is not emitted when the DMARC header.from differs from the From domain', () => {
    const { signals } = detect({
      authenticationResults: [`${TRUSTED}; dmarc=fail header.from=other.test`],
      trustedAuthServIds: [TRUSTED],
    });

    expect(dmarcSignals(signals)).toHaveLength(0);
  });

  it('does not throw and emits no signal for malformed authentication input', () => {
    const undefinedInput = detect({ authenticationResults: undefined, trustedAuthServIds: [TRUSTED] });
    expect(dmarcSignals(undefinedInput.signals)).toHaveLength(0);

    const emptyHeader = detect({ authenticationResults: [''], trustedAuthServIds: [TRUSTED] });
    expect(dmarcSignals(emptyHeader.signals)).toHaveLength(0);
  });
});

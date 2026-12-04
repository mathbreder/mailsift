import { describe, expect, it } from 'vitest';
import { getSecurityAnalysisBody } from '../../src/application/analyze-email-security.use-case.js';
import { SECURITY_BODY_LIMIT } from '../../src/domain/email-message.js';

describe('getSecurityAnalysisBody', () => {
  it('uses securityBodyText and enforces SECURITY_BODY_LIMIT', () => {
    const securityBodyText = 'x'.repeat(SECURITY_BODY_LIMIT + 100);

    const body = getSecurityAnalysisBody({
      textBody: 'AI-limited body',
      securityBodyText,
    });

    expect(body).toHaveLength(SECURITY_BODY_LIMIT);
    expect(body).toBe(`${'x'.repeat(SECURITY_BODY_LIMIT - 3)}...`);
  });

  it('falls back to textBody when securityBodyText is absent', () => {
    expect(getSecurityAnalysisBody({ textBody: 'bounded fallback' })).toBe('bounded fallback');
  });
});

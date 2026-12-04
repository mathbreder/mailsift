import { describe, expect, it } from 'vitest';
import {
  CHARACTER_LIMIT,
  SECURITY_BODY_LIMIT,
  truncateBody,
  truncateSecurityBody,
} from '../../../src/domain/email-message';

describe('security body bound', () => {
  it('uses a larger limit than the AI body limit, which is unchanged', () => {
    expect(CHARACTER_LIMIT).toBe(6_000);
    expect(SECURITY_BODY_LIMIT).toBe(20_000);
  });

  it('keeps a body at or under the limit unchanged', () => {
    const body = 'Synthetic body for example.com. '.repeat(10);

    expect(truncateSecurityBody(body)).toBe(body);
  });

  it('truncates a longer body to exactly SECURITY_BODY_LIMIT, keeping the start', () => {
    const body = 'a'.repeat(SECURITY_BODY_LIMIT + 500);

    const result = truncateSecurityBody(body);

    expect(result).toHaveLength(SECURITY_BODY_LIMIT);
    expect(result.endsWith('...')).toBe(true);
    expect(result.startsWith('aaa')).toBe(true);
  });

  it('keeps more text than the AI truncation for the same input', () => {
    const body = 'b'.repeat(15_000);

    expect(truncateBody(body)).toHaveLength(CHARACTER_LIMIT);
    expect(truncateSecurityBody(body)).toHaveLength(15_000);
  });

  it('leaves truncateBody behavior unchanged', () => {
    const body = 'c'.repeat(CHARACTER_LIMIT + 1);

    const result = truncateBody(body);

    expect(result).toHaveLength(CHARACTER_LIMIT);
    expect(result.endsWith('...')).toBe(true);
  });
});

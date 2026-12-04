import { describe, expect, it } from 'vitest';
import { denyNetwork, NetworkDeniedError } from '../support/deny-network';
import {
  assertPassive,
  isPassiveOperation,
  PASSIVE_ANALYSIS_POLICY,
  PASSIVE_OPERATIONS,
  PassiveAnalysisViolationError,
} from '../../src/domain/passive-analysis-policy';

denyNetwork();

describe('PASSIVE_ANALYSIS_POLICY', () => {
  it('forbids network, DNS, rendering and attachment bytes', () => {
    expect(PASSIVE_ANALYSIS_POLICY).toEqual({
      networkAllowed: false,
      dnsAllowed: false,
      renderingAllowed: false,
      attachmentBytesAllowed: false,
    });
  });

  it('is frozen so the policy cannot be relaxed at runtime', () => {
    expect(Object.isFrozen(PASSIVE_ANALYSIS_POLICY)).toBe(true);
  });
});

describe('assertPassive: allowed operations', () => {
  it.each([...PASSIVE_OPERATIONS])('accepts %s', (operation) => {
    expect(isPassiveOperation(operation)).toBe(true);
    expect(() => assertPassive(operation)).not.toThrow();
  });

  it('allows exactly the two deterministic detector steps', () => {
    expect([...PASSIVE_OPERATIONS]).toEqual([
      'detect-prompt-injection',
      'detect-security-signals',
    ]);
  });
});

describe('assertPassive: operations outside the allowed set', () => {
  it.each([
    ['an HTTP request', 'send-http-request'],
    ['a DNS lookup', 'resolve-dns'],
    ['remote image loading', 'fetch-remote-image'],
    ['attachment byte access', 'read-attachment-bytes'],
    ['rendering HTML', 'render-html-body'],
    ['the AI channel', 'call-ai-model'],
    ['a threat-intel lookup', 'lookup-threat-intel'],
  ])('rejects %s (%s)', (_label, operation) => {
    expect(isPassiveOperation(operation)).toBe(false);
    expect(() => assertPassive(operation)).toThrow(PassiveAnalysisViolationError);
  });

  it('reports the rejected operation name on the error', () => {
    try {
      assertPassive('send-http-request');
      expect.unreachable('assertPassive should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(PassiveAnalysisViolationError);
      expect((error as PassiveAnalysisViolationError).operation).toBe('send-http-request');
      expect((error as Error).name).toBe('PassiveAnalysisViolationError');
    }
  });
});

describe('assertPassive: malformed operation names', () => {
  it.each([
    ['empty string', ''],
    ['leading whitespace', ' detect-prompt-injection'],
    ['trailing newline', 'detect-security-signals\n'],
    ['wrong case', 'Detect-Prompt-Injection'],
    ['truncated name', 'detect-prompt'],
    ['extended name', 'detect-prompt-injection-now'],
    ['inherited key constructor', 'constructor'],
    ['inherited key __proto__', '__proto__'],
    ['inherited key toString', 'toString'],
    ['null', null],
    ['undefined', undefined],
    ['number', 42],
    ['object', { operation: 'detect-prompt-injection' }],
    ['array wrapping a valid name', ['detect-prompt-injection']],
    ['symbol', Symbol('detect-prompt-injection')],
  ])('rejects %s', (_label, value) => {
    expect(isPassiveOperation(value)).toBe(false);
    expect(() => assertPassive(value)).toThrow(PassiveAnalysisViolationError);
  });
});

describe('network denial harness', () => {
  it('makes fetch throw NetworkDeniedError during this suite', () => {
    expect(() => fetch('https://example.com/')).toThrow(NetworkDeniedError);
  });
});

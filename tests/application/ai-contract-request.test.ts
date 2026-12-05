import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AI_CONTRACT_MAX_ATTEMPTS,
  requestContractResponse,
} from '../../src/application/ai-contract-request';
import {
  AiParseError,
  AiSchemaError,
  AiTransportError,
  OllamaConnectionError,
} from '../../src/shared/errors';
import { fail, ok, type Result } from '../../src/shared/result';
import {
  ORGANIZATIONAL_CONTRACT_V1,
  SECURITY_CONTRACT_V1,
} from '../../src/domain/ai-contracts/index';

const CANARY = 'SYNTHETIC-CANARY-REQ-7C30';

const VALID_ORG = JSON.stringify({
  categories: ['work'],
  priority: 'low',
  summary: 'Resumo sintético.',
  suggested_action: 'archive',
  risk: 'normal',
});

const INVALID_ORG_ENUM = JSON.stringify({
  categories: ['work'],
  priority: 'low',
  summary: 'Resumo sintético.',
  suggested_action: 'archive',
  risk: CANARY,
});

const PROSE = `Claro! ${CANARY}`;

let consoleLines: string[];

beforeEach(() => {
  consoleLines = [];
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map((arg) => String(arg)).join(' '));
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

function scripted(...responses: Result<string>[]) {
  const send = vi.fn(async (): Promise<Result<string>> => {
    const next = responses.shift();
    if (!next) {
      throw new Error('no scripted response left');
    }
    return next;
  });
  return send;
}

describe('requestContractResponse: attempt budget', () => {
  it('allows exactly one retry, so the default budget is two total attempts', () => {
    expect(AI_CONTRACT_MAX_ATTEMPTS).toBe(2);
  });

  it('returns the validated value on the first attempt without retrying', async () => {
    const send = scripted(ok(VALID_ORG));
    const result = await requestContractResponse(ORGANIZATIONAL_CONTRACT_V1, send);
    expect(result.success).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('recovers when the retry produces a valid contract response', async () => {
    const send = scripted(ok(PROSE), ok(VALID_ORG));
    const result = await requestContractResponse(ORGANIZATIONAL_CONTRACT_V1, send);
    expect(result.success && result.value.priority).toBe('low');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('stops after the budget when every response fails its contract', async () => {
    const send = scripted(ok(PROSE), ok(INVALID_ORG_ENUM), ok(VALID_ORG));
    const result = await requestContractResponse(ORGANIZATIONAL_CONTRACT_V1, send);
    expect(result.success).toBe(false);
    expect(send).toHaveBeenCalledTimes(AI_CONTRACT_MAX_ATTEMPTS);
  });

  it('honors a custom budget', async () => {
    const send = scripted(ok(PROSE), ok(PROSE), ok(VALID_ORG));
    await requestContractResponse(ORGANIZATIONAL_CONTRACT_V1, send, 3);
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe('requestContractResponse: typed failures', () => {
  it('reports a parse failure as AiParseError after the budget', async () => {
    const result = await requestContractResponse(ORGANIZATIONAL_CONTRACT_V1, scripted(ok(PROSE), ok(PROSE)));
    expect(!result.success && result.error).toBeInstanceOf(AiParseError);
    expect(!result.success && (result.error as AiParseError).code).toBe('JSON_INVALID');
  });

  it('reports a schema failure as AiSchemaError with the schema ID and field', async () => {
    const result = await requestContractResponse(
      ORGANIZATIONAL_CONTRACT_V1,
      scripted(ok(INVALID_ORG_ENUM), ok(INVALID_ORG_ENUM))
    );
    expect(!result.success && result.error).toBeInstanceOf(AiSchemaError);
    if (result.success || !(result.error instanceof AiSchemaError)) {
      throw new Error('expected AiSchemaError');
    }
    expect(result.error.schemaId).toBe('organizational-v1');
    expect(result.error.field).toBe('risk');
    expect(result.error.reason).toBe('not_allowed');
  });

  it('validates the security contract with its own schema ID', async () => {
    const securityVerdict = JSON.stringify({
      classification: 'trusted',
      confidence: 'high',
      summary: 'Resumo.',
      reasons: [],
    });
    const result = await requestContractResponse(SECURITY_CONTRACT_V1, scripted(ok(securityVerdict)));
    expect(result.success && result.value.classification).toBe('trusted');
  });
});

describe('requestContractResponse: transport failures are never retried', () => {
  const transportErrors: Array<[string, Error]> = [
    ['connection', new OllamaConnectionError()],
    ['timeout', new AiTransportError('TIMEOUT', 'The AI did not respond within the time limit.')],
    ['cancelled', new AiTransportError('CANCELLED', 'The request was cancelled.')],
    ['http error', new AiTransportError('HTTP_ERROR', 'Ollama returned HTTP 500.', 500)],
    ['oversized envelope', new AiTransportError('RESPONSE_TOO_LARGE', 'Too large.')],
  ];

  for (const [label, error] of transportErrors) {
    it(`does not retry a ${label} failure and returns the same error`, async () => {
      const send = vi.fn(async (): Promise<Result<string>> => fail(error));
      const result = await requestContractResponse(ORGANIZATIONAL_CONTRACT_V1, send);
      expect(send).toHaveBeenCalledTimes(1);
      expect(!result.success && result.error).toBe(error);
    });
  }
});

describe('requestContractResponse: diagnostics never carry model or transport content', () => {
  it('keeps the canary out of returned errors and of the logs', async () => {
    const result = await requestContractResponse(
      ORGANIZATIONAL_CONTRACT_V1,
      scripted(ok(INVALID_ORG_ENUM), ok(PROSE))
    );
    expect(result.success).toBe(false);
    if (result.success) {
      throw new Error('expected failure');
    }
    expect(result.error.message).not.toContain(CANARY);
    expect(String(result.error.stack ?? '')).not.toContain(CANARY);
    expect(consoleLines.join('\n')).not.toContain(CANARY);
    expect(consoleLines.join('\n')).toContain('AI contract failure (attempt 1/2)');
  });

  it('logs only the fixed diagnostic codes, schema ID and field name', async () => {
    await requestContractResponse(ORGANIZATIONAL_CONTRACT_V1, scripted(ok(INVALID_ORG_ENUM), ok(VALID_ORG)));
    const retryLine = consoleLines.find((line) => line.includes('AI contract failure'));
    expect(retryLine).toContain('SCHEMA_INVALID schema=organizational-v1 field=risk reason=not_allowed');
    expect(consoleLines.join('\n')).not.toContain(CANARY);
  });
});

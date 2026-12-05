import { Result, ok, fail } from '../shared/result.js';
import { AiParseError, AiSchemaError } from '../shared/errors.js';
import { logger } from '../shared/logger.js';
import { parseAiContract, type AiContract, type AiContractFailure } from '../domain/ai-contracts/index.js';

const log = logger.scoped('ai');

/**
 * Total transport calls allowed for one classification: the initial request
 * plus one retry, and only when the response fails its contract. Transport
 * failures, cancellation and unsupported contracts are never retried.
 */
export const AI_CONTRACT_MAX_ATTEMPTS = 2;

function toContractError(failure: AiContractFailure): AiParseError | AiSchemaError {
  if (failure.kind === 'parse') {
    return new AiParseError(failure.code, failure.schemaId);
  }
  return new AiSchemaError(failure.schemaId, failure.field, failure.reason);
}

/**
 * Describes a contract failure with fixed codes only, for the diagnostic log.
 * Field names come from the trusted contract, so they are safe to log.
 */
function describeFailure(failure: AiContractFailure): string {
  if (failure.kind === 'parse') {
    return `${failure.code} schema=${failure.schemaId}`;
  }
  const field = failure.field ?? '-';
  return `${failure.code} schema=${failure.schemaId} field=${field} reason=${failure.reason}`;
}

/**
 * Sends one request and validates the response against `contract`, retrying
 * only contract failures within `maxAttempts`. Returns the first failure that
 * cannot be retried, so the caller applies no AI-derived tags on failure.
 */
export async function requestContractResponse<T>(
  contract: AiContract<T>,
  send: () => Promise<Result<string>>,
  maxAttempts: number = AI_CONTRACT_MAX_ATTEMPTS
): Promise<Result<T>> {
  let attempt = 1;
  for (;;) {
    const sent = await send();
    if (!sent.success) {
      return sent;
    }

    log.info(`AI response received (${sent.value.length} chars).`);

    const parsed = parseAiContract(contract, sent.value);
    if (parsed.success) {
      return ok(parsed.value);
    }

    if (attempt >= maxAttempts) {
      return fail(toContractError(parsed.failure));
    }

    log.info(
      `AI contract failure (attempt ${attempt}/${maxAttempts}): ${describeFailure(parsed.failure)}. Retrying…`
    );
    attempt++;
  }
}

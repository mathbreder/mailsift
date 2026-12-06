/**
 * Application-specific errors.
 * Each carries a user-friendly message.
 *
 * AI failures are split by where they happen, so callers can decide on
 * retries without inspecting messages:
 * - `AiTransportError`: the request failed at runtime (connection, timeout,
 *   HTTP status, cancellation, malformed envelope). Never retried.
 * - `AiParseError`: the model text is not JSON or exceeds the size limit.
 * - `AiSchemaError`: the JSON does not match the versioned contract.
 *
 * Messages and properties hold only fixed text, schema field names and
 * numeric status codes, never HTTP bodies, model values or exception text.
 */

export type AiTransportCode =
  | 'CONNECTION'
  | 'TIMEOUT'
  | 'HTTP_ERROR'
  | 'MODEL_NOT_FOUND'
  | 'RESPONSE_TOO_LARGE'
  | 'CANCELLED'
  | 'TRANSPORT_INVALID';

export class AiTransportError extends Error {
  readonly code: AiTransportCode;
  readonly status: number | undefined;

  constructor(code: AiTransportCode, message: string, status?: number) {
    super(message);
    this.name = 'AiTransportError';
    this.code = code;
    this.status = status;
  }
}

export class OllamaConnectionError extends AiTransportError {
  constructor() {
    super(
      'CONNECTION',
      'Não foi possível conectar ao Ollama.\n\n' +
        'Verifique se o Ollama está em execução:\n' +
        '  ollama serve\n\n' +
        'O add-on precisa do Ollama em http://127.0.0.1:11434'
    );
    this.name = 'OllamaConnectionError';
  }
}

export class OllamaModelNotFoundError extends AiTransportError {
  constructor(model: string) {
    super(
      'MODEL_NOT_FOUND',
      `O modelo "${model}" não foi encontrado no Ollama.\n\n` +
        `Instale com:\n` +
        `  ollama pull ${model}`
    );
    this.name = 'OllamaModelNotFoundError';
  }
}

export type AiParseCode = 'JSON_INVALID' | 'RESPONSE_TOO_LARGE';

const AI_PARSE_DETAILS: Record<AiParseCode, string> = {
  JSON_INVALID: 'the AI returned text that is not valid JSON.',
  RESPONSE_TOO_LARGE: 'the AI response exceeds the size limit.',
};

export class AiParseError extends Error {
  readonly code: AiParseCode;
  readonly schemaId: string;

  constructor(code: AiParseCode, schemaId: string) {
    super(
      `The AI returned an invalid response: ${AI_PARSE_DETAILS[code]}\n\n` +
        'No tags were applied to the email.'
    );
    this.name = 'AiParseError';
    this.code = code;
    this.schemaId = schemaId;
  }
}

const AI_SCHEMA_REASONS: Record<string, string> = {
  not_object: 'the response is not a JSON object',
  missing: 'a required field is missing',
  unknown_key: 'the response contains a field that is not allowed',
  wrong_type: 'a field has the wrong type',
  not_allowed: 'a field has a value outside the allowed list',
  empty: 'a field is empty',
  too_long: 'a field is too long',
  too_many_items: 'a list has too many items',
  duplicate_item: 'a list repeats an item',
};

export class AiSchemaError extends Error {
  readonly code = 'SCHEMA_INVALID' as const;
  readonly schemaId: string;
  readonly field: string | null;
  readonly reason: string;

  constructor(schemaId: string, field: string | null, reason: string) {
    const subject = field === null ? '' : ` (field "${field}")`;
    const detail = AI_SCHEMA_REASONS[reason] ?? 'the response does not match the contract';
    super(
      `The AI returned an invalid response: ${detail}${subject}.\n\n` +
        'No tags were applied to the email.'
    );
    this.name = 'AiSchemaError';
    this.schemaId = schemaId;
    this.field = field;
    this.reason = reason;
  }
}

export class NoMessageSelectedError extends Error {
  constructor() {
    super(
      'No email selected.\n\n' +
        'Select an email in your inbox and try again.'
    );
    this.name = 'NoMessageSelectedError';
  }
}

export class NoMailTabError extends Error {
  constructor() {
    super(
      'No mail tab found.\n\n' +
        'Open a mail folder and try again.'
    );
    this.name = 'NoMailTabError';
  }
}

export class EmptyMessageError extends Error {
  constructor() {
    super(
      'The selected email is empty or its content could not be read.'
    );
    this.name = 'EmptyMessageError';
  }
}

export class PromptInjectionDetectedError extends Error {
  readonly patterns: readonly string[];

  constructor(patterns: string[], severity: string) {
    const patternList = patterns.map((p) => `• ${p}`).join('\n');
    super(
      `⚠️ Prompt injection attempt detected in this email!\n\n` +
        `Classification was blocked for security.\n\n` +
        `Patterns found (${severity}):\n${patternList}\n\n` +
        `This email appears to contain disguised instructions\n` +
        `aimed at manipulating the AI classifier.`
    );
    this.name = 'PromptInjectionDetectedError';
    this.patterns = patterns;
  }
}

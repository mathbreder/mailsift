/**
 * Application-specific errors.
 * Each carries a user-friendly message.
 */

export class OllamaConnectionError extends Error {
  constructor() {
    super(
      'Could not connect to Ollama.\n\n' +
        'Make sure Ollama is running:\n' +
        '  ollama serve\n\n' +
        'The add-on needs Ollama at http://127.0.0.1:11434'
    );
    this.name = 'OllamaConnectionError';
  }
}

/**
 * Standard-mode-only error: fetch() cannot distinguish "server offline"
 * from "server up but rejecting this Origin (CORS)" — both surface as
 * the same generic TypeError. Tell the user about both possibilities.
 */
export class OllamaCorsOrOfflineError extends Error {
  constructor() {
    super(
      'Could not reach Ollama at http://127.0.0.1:11434.\n\n' +
        'This has two possible causes:\n\n' +
        '1. Ollama is not running. Start it with:\n' +
        '     ollama serve\n\n' +
        '2. Ollama is running but is blocking this browser extension (CORS).\n' +
        '   Configure it once with:\n' +
        '     setx OLLAMA_ORIGINS "moz-extension://*,chrome-extension://*,safari-web-extension://*"\n' +
        '   then close Ollama from the tray icon and open it again.\n\n' +
        'See the README "Standard Mode" section for full instructions.'
    );
    this.name = 'OllamaCorsOrOfflineError';
  }
}

export class OllamaModelNotFoundError extends Error {
  constructor(model: string) {
    super(
      `Model "${model}" was not found in Ollama.\n\n` +
        `Install it with:\n` +
        `  ollama pull ${model}`
    );
    this.name = 'OllamaModelNotFoundError';
  }
}

export class OllamaInvalidResponseError extends Error {
  constructor(detail: string) {
    super(
      `The AI returned an invalid response: ${detail}\n\n` +
        'No tags were applied to the email.'
    );
    this.name = 'OllamaInvalidResponseError';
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

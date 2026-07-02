/**
 * Minimalist, safe logger.
 *
 * - Never logs full email bodies (only metadata).
 * - Prefixes messages with [TB-Ollama] for easy identification in the console.
 */

const PREFIX = '[TB-Ollama]';

export const logger = {
  info(...args: unknown[]): void {
    console.info(PREFIX, ...args);
  },

  warn(...args: unknown[]): void {
    console.warn(PREFIX, ...args);
  },

  error(...args: unknown[]): void {
    console.error(PREFIX, ...args);
  },

  /**
   * Safe logging of email metadata — NEVER logs the body.
   */
  emailMeta(subject: string, messageId: number): void {
    console.info(PREFIX, `Email #${messageId} — subject="${truncate(subject, 80)}"`);
  },
};

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 3) + '...';
}

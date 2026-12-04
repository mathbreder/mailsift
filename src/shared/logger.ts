/**
 * Minimalist, safe logger.
 *
 * - Never logs full email bodies (only metadata).
 * - Prefixes messages with [TB-Ollama] for easy identification in the console.
 */

const PREFIX = '[TB-Ollama]';

const LOG_BUFFER_KEY = 'debug_log_buffer';
const LOG_BUFFER_LIMIT = 1000;

let bufferWrites: Promise<void> = Promise.resolve();

export const logger = {
  info(...args: unknown[]): void {
    console.info(PREFIX, ...args);
    persist('INFO', args);
  },

  warn(...args: unknown[]): void {
    console.warn(PREFIX, ...args);
    persist('WARN', args);
  },

  error(...args: unknown[]): void {
    console.error(PREFIX, ...args);
    persist('ERROR', args);
  },

  /**
   * Safe logging of email metadata — NEVER logs the body.
   */
  emailMeta(subject: string, messageId: number): void {
    const text = `Email #${messageId} — subject="${truncate(subject, 80)}"`;
    console.info(PREFIX, text);
    persist('INFO', [text]);
  },
};

/** Returns the buffered log lines (oldest first), for export. */
export async function readLogBuffer(): Promise<string[]> {
  const result = await browser.storage.local.get(LOG_BUFFER_KEY);
  const data = result[LOG_BUFFER_KEY];
  return Array.isArray(data) ? (data as string[]) : [];
}

/** Empties the buffered log lines. */
export async function clearLogBuffer(): Promise<void> {
  await browser.storage.local.remove(LOG_BUFFER_KEY);
}

function persist(level: string, args: unknown[]): void {
  const line = `${new Date().toISOString()} ${level} ${args.map(formatArg).join(' ')}`;
  bufferWrites = bufferWrites
    .then(() => appendLine(line))
    .catch(() => undefined);
}

async function appendLine(line: string): Promise<void> {
  const lines = await readLogBuffer();
  lines.push(line);
  await browser.storage.local.set({ [LOG_BUFFER_KEY]: lines.slice(-LOG_BUFFER_LIMIT) });
}

function formatArg(arg: unknown): string {
  if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
  if (typeof arg === 'string') return arg;
  try {
    return JSON.stringify(arg) ?? String(arg);
  } catch {
    return String(arg);
  }
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 3) + '...';
}

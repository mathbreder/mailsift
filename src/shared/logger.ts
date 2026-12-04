/**
 * Minimalist, safe logger.
 *
 * - Never logs full email bodies (only metadata).
 * - Every message is redacted (URLs reduced to scheme and host, email
 *   addresses replaced) before it reaches the console or the persisted
 *   buffer, so tokens in error messages cannot leak.
 * - Prefixes messages with [Mailsift] for easy identification in the console.
 */

import { redactLogLines, redactText } from './redaction.js';

const PREFIX = '[Mailsift]';

const LOG_BUFFER_KEY = 'debug_log_buffer';
const LOG_BUFFER_LIMIT = 1000;

type LogLevel = 'INFO' | 'WARN' | 'ERROR';

let bufferWrites: Promise<void> = Promise.resolve();

function write(level: LogLevel, args: unknown[]): void {
  const message = redactText(args.map(formatArg).join(' '));
  switch (level) {
    case 'INFO':
      console.info(PREFIX, message);
      break;
    case 'WARN':
      console.warn(PREFIX, message);
      break;
    case 'ERROR':
      console.error(PREFIX, message);
      break;
  }
  persist(level, message);
}

export const logger = {
  info(...args: unknown[]): void {
    write('INFO', args);
  },

  warn(...args: unknown[]): void {
    write('WARN', args);
  },

  error(...args: unknown[]): void {
    write('ERROR', args);
  },

  /**
   * Safe logging of an email reference. Logs only the Thunderbird message
   * id: the subject is never logged.
   */
  emailMeta(messageId: number): void {
    write('INFO', [`Email #${messageId} resolved.`]);
  },
};

/**
 * Returns the buffered log lines (oldest first), for export. Lines written
 * before redaction existed are sanitized here once and written back.
 */
export async function readLogBuffer(): Promise<string[]> {
  const result = await browser.storage.local.get(LOG_BUFFER_KEY);
  const data = result[LOG_BUFFER_KEY];
  if (!Array.isArray(data)) return [];

  const sanitized = redactLogLines(data);
  if (sanitized.changed) {
    try {
      await browser.storage.local.set({ [LOG_BUFFER_KEY]: sanitized.lines });
    } catch {
      return sanitized.lines;
    }
  }
  return sanitized.lines;
}

/** Empties the buffered log lines. */
export async function clearLogBuffer(): Promise<void> {
  await browser.storage.local.remove(LOG_BUFFER_KEY);
}

function persist(level: string, message: string): void {
  const line = `${new Date().toISOString()} ${level} ${message}`;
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

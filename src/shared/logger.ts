/**
 * Minimalist, safe logger.
 *
 * - Never logs full email bodies (only metadata).
 * - Every message is redacted (URLs reduced to scheme and host, email
 *   addresses replaced) before it reaches the console or the persisted
 *   buffer, so tokens in error messages cannot leak.
 * - Every entry names its component (`logger.scoped`), so the Logs tab can
 *   filter by it. The stored line format is described in `log-line.ts`.
 * - Prefixes messages with [Mailsift] for easy identification in the console.
 */

import { redactLogLines, redactText } from './redaction.js';
import {
  DEFAULT_COMPONENT,
  formatLogLine,
  normalizeComponent,
  type LogLevel,
} from './log-line.js';
import { parseLogResolutions, type LogResolution } from './log-diagnostics.js';

const PREFIX = '[Mailsift]';

const LOG_BUFFER_KEY = 'debug_log_buffer';
const LOG_BUFFER_LIMIT = 1000;
const LOG_RESOLUTIONS_KEY = 'debug_log_resolutions';
const LOG_RESOLUTIONS_LIMIT = 200;

export interface ScopedLogger {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
  /**
   * Safe logging of an email reference. Logs only the Thunderbird message
   * id: the subject is never logged.
   */
  emailMeta(messageId: number): void;
}

let bufferWrites: Promise<void> = Promise.resolve();

function write(component: string, level: LogLevel, args: unknown[]): void {
  const message = redactText(args.map(formatArg).join(' '));
  switch (level) {
    case 'INFO':
      console.info(PREFIX, `[${component}]`, message);
      break;
    case 'WARN':
      console.warn(PREFIX, `[${component}]`, message);
      break;
    case 'ERROR':
      console.error(PREFIX, `[${component}]`, message);
      break;
  }
  persist(component, level, message);
}

function createScopedLogger(component: string): ScopedLogger {
  const name = normalizeComponent(component);
  return {
    info(...args) {
      write(name, 'INFO', args);
    },

    warn(...args) {
      write(name, 'WARN', args);
    },

    error(...args) {
      write(name, 'ERROR', args);
    },

    emailMeta(messageId) {
      write(name, 'INFO', [`Email #${messageId} resolved.`]);
    },
  };
}

/**
 * Default logger, component `core`. Modules call `logger.scoped('<name>')`
 * once and log through the returned logger, so entries carry their component.
 */
export const logger: ScopedLogger & { scoped(component: string): ScopedLogger } = {
  ...createScopedLogger(DEFAULT_COMPONENT),
  scoped: createScopedLogger,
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

/** Reads the error resolution marks used by the active/historical split. */
export async function readLogResolutions(): Promise<LogResolution[]> {
  const result = await browser.storage.local.get(LOG_RESOLUTIONS_KEY);
  return parseLogResolutions(result[LOG_RESOLUTIONS_KEY]);
}

/**
 * Marks error groups (by group key) as resolved at `now`. An error that occurs
 * again later is active again, because its last occurrence is after the mark.
 */
export async function markLogErrorsResolved(keys: readonly string[], now: number = Date.now()): Promise<void> {
  if (keys.length === 0) return;
  const marked = new Set(keys);
  const current = await readLogResolutions();
  const next: LogResolution[] = [
    ...current.filter((record) => !marked.has(record.key)),
    ...keys.map((key) => ({ key, resolvedAt: now })),
  ];
  await browser.storage.local.set({ [LOG_RESOLUTIONS_KEY]: next.slice(-LOG_RESOLUTIONS_LIMIT) });
}

/** Empties the buffered log lines and their resolution marks. */
export async function clearLogBuffer(): Promise<void> {
  await browser.storage.local.remove(LOG_BUFFER_KEY);
  await browser.storage.local.remove(LOG_RESOLUTIONS_KEY);
}

function persist(component: string, level: LogLevel, message: string): void {
  const line = formatLogLine(new Date().toISOString(), level, component, message);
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

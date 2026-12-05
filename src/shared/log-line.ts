/**
 * Format and parsing of persisted log lines. Pure: no storage, no DOM.
 *
 * A stored line has the form `<ISO time> <LEVEL> [<component>] <message>`.
 * Lines written before components existed (`<ISO time> <LEVEL> <message>`)
 * are still read, with component `unknown`. Anything that matches neither
 * shape becomes an `UNKNOWN` row, so one corrupt entry never hides the rest.
 */

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export type ParsedSeverity = LogLevel | 'UNKNOWN';

/** Component used when a logger is called without `logger.scoped`. */
export const DEFAULT_COMPONENT = 'core';

/** Component of rows whose line carries no component (legacy or malformed). */
export const UNKNOWN_COMPONENT = 'unknown';

export const COMPONENT_PATTERN = /^[a-z][a-z-]{0,31}$/;

const STRUCTURED_LINE = /^(\S+) (INFO|WARN|ERROR) \[([a-z][a-z-]{0,31})\] ([\s\S]*)$/;
const LEGACY_LINE = /^(\S+) (INFO|WARN|ERROR) ([\s\S]*)$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]+/g;

export interface ParsedLogLine {
  /** Epoch milliseconds of the entry, or null when the timestamp is unreadable. */
  time: number | null;
  severity: ParsedSeverity;
  component: string;
  message: string;
}

/** Returns the component name, or `unknown` when it is not a safe identifier. */
export function normalizeComponent(component: string): string {
  return COMPONENT_PATTERN.test(component) ? component : UNKNOWN_COMPONENT;
}

/**
 * Builds one persisted line. Control characters in the message (newlines
 * included) become spaces, so a message can never forge a second line.
 * The message is expected to be redacted already.
 */
export function formatLogLine(
  isoTime: string,
  level: LogLevel,
  component: string,
  message: string
): string {
  return `${isoTime} ${level} [${normalizeComponent(component)}] ${message.replace(CONTROL_CHARS, ' ')}`;
}

function toRow(timestamp: string, severity: LogLevel, component: string, message: string): ParsedLogLine {
  const parsed = Date.parse(timestamp);
  return {
    time: Number.isNaN(parsed) ? null : parsed,
    severity,
    component,
    message,
  };
}

/** Parses one stored line. Never throws; unreadable input becomes an UNKNOWN row. */
export function parseLogLine(line: string): ParsedLogLine {
  if (typeof line === 'string') {
    const structured = STRUCTURED_LINE.exec(line);
    if (structured) {
      return toRow(structured[1], structured[2] as LogLevel, structured[3], structured[4]);
    }
    const legacy = LEGACY_LINE.exec(line);
    if (legacy) {
      return toRow(legacy[1], legacy[2] as LogLevel, UNKNOWN_COMPONENT, legacy[3]);
    }
  }
  return {
    time: null,
    severity: 'UNKNOWN',
    component: UNKNOWN_COMPONENT,
    message: typeof line === 'string' ? line : '',
  };
}

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COMPONENT,
  UNKNOWN_COMPONENT,
  formatLogLine,
  normalizeComponent,
  parseLogLine,
} from '../../src/shared/log-line';

const TIME = '2026-12-05T12:00:00.000Z';

describe('formatLogLine', () => {
  it('writes time, level, bracketed component and message', () => {
    expect(formatLogLine(TIME, 'WARN', 'ai', 'Retry later.')).toBe(
      `${TIME} WARN [ai] Retry later.`
    );
  });

  it('replaces an unsafe component name with unknown', () => {
    expect(formatLogLine(TIME, 'INFO', 'Bad Name!', 'x')).toBe(`${TIME} INFO [unknown] x`);
    expect(formatLogLine(TIME, 'INFO', '', 'x')).toBe(`${TIME} INFO [unknown] x`);
  });

  it('turns newlines and control characters into spaces so a message cannot forge a line', () => {
    const line = formatLogLine(TIME, 'ERROR', 'ai', 'first\n' + TIME + ' INFO [x] forged\r\tend');
    expect(line.split('\n')).toHaveLength(1);
    expect(line).not.toMatch(/[\r\t]/);
  });
});

describe('parseLogLine', () => {
  it('reads a structured line back into its parts', () => {
    const parsed = parseLogLine(formatLogLine(TIME, 'ERROR', 'threat-intel', 'lookup failed'));
    expect(parsed).toEqual({
      time: Date.parse(TIME),
      severity: 'ERROR',
      component: 'threat-intel',
      message: 'lookup failed',
    });
  });

  it('keeps a message that itself contains brackets', () => {
    const parsed = parseLogLine(`${TIME} INFO [settings] Saved [draft] values.`);
    expect(parsed.component).toBe('settings');
    expect(parsed.message).toBe('Saved [draft] values.');
  });

  it('reads a legacy line without a component as unknown', () => {
    const parsed = parseLogLine(`${TIME} INFO Classification completed.`);
    expect(parsed).toEqual({
      time: Date.parse(TIME),
      severity: 'INFO',
      component: UNKNOWN_COMPONENT,
      message: 'Classification completed.',
    });
  });

  it('reads a legacy "[component]" prefix written before components existed', () => {
    const parsed = parseLogLine(`${TIME} INFO [experiment] Response received.`);
    expect(parsed.component).toBe('experiment');
    expect(parsed.message).toBe('Response received.');
  });

  it('keeps the row for an unreadable timestamp, with a null time', () => {
    const parsed = parseLogLine('not-a-date WARN [ai] message');
    expect(parsed).toEqual({ time: null, severity: 'WARN', component: 'ai', message: 'message' });
  });

  it('marks a line that matches no shape as UNKNOWN without throwing', () => {
    expect(parseLogLine('just some text')).toEqual({
      time: null,
      severity: 'UNKNOWN',
      component: UNKNOWN_COMPONENT,
      message: 'just some text',
    });
  });

  it('does not match an unknown level', () => {
    expect(parseLogLine(`${TIME} DEBUG [ai] message`).severity).toBe('UNKNOWN');
  });

  it('handles non-string input as an empty UNKNOWN row', () => {
    expect(parseLogLine(undefined as unknown as string)).toEqual({
      time: null,
      severity: 'UNKNOWN',
      component: UNKNOWN_COMPONENT,
      message: '',
    });
  });
});

describe('normalizeComponent', () => {
  it('keeps lowercase names with dashes and falls back otherwise', () => {
    expect(normalizeComponent('auto-analysis')).toBe('auto-analysis');
    expect(normalizeComponent(DEFAULT_COMPONENT)).toBe('core');
    expect(normalizeComponent('Upper')).toBe(UNKNOWN_COMPONENT);
    expect(normalizeComponent('a'.repeat(40))).toBe(UNKNOWN_COMPONENT);
  });
});

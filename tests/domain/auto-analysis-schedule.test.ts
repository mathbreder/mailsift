import { describe, expect, it } from 'vitest';
import { isWithinWindow, nextWindowOpening, type ScheduleWindow } from '../../src/domain/auto-analysis-schedule';

/** Synthetic window, 09:00 to 17:00 on weekdays (Mon=1 .. Fri=5). */
const DAY: ScheduleWindow = { startTime: '09:00', endTime: '17:00', activeDays: [1, 2, 3, 4, 5] };
/** Overnight window 22:00 to 06:00 every day. */
const NIGHT: ScheduleWindow = { startTime: '22:00', endTime: '06:00', activeDays: [0, 1, 2, 3, 4, 5, 6] };

/** Local-time date; the test process runs in local time, so the rules are checked in local time. */
function at(year: number, month: number, day: number, hour: number, minute = 0): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

describe('isWithinWindow', () => {
  it('is open inside a day window and closed at its end', () => {
    expect(isWithinWindow(DAY, at(2026, 12, 7, 10))).toBe(true);
    expect(isWithinWindow(DAY, at(2026, 12, 7, 17))).toBe(false);
  });

  it('is closed on an inactive day', () => {
    expect(isWithinWindow(DAY, at(2026, 12, 6, 10))).toBe(false);
  });

  it('handles a window that crosses midnight', () => {
    expect(isWithinWindow(NIGHT, at(2026, 12, 7, 23))).toBe(true);
    expect(isWithinWindow(NIGHT, at(2026, 12, 7, 3))).toBe(true);
    expect(isWithinWindow(NIGHT, at(2026, 12, 7, 12))).toBe(false);
  });
});

describe('nextWindowOpening', () => {
  it('returns now while the window is open', () => {
    const now = at(2026, 12, 7, 10);
    expect(nextWindowOpening(DAY, now)?.getTime()).toBe(now.getTime());
  });

  it('returns today start when it is later today', () => {
    expect(nextWindowOpening(DAY, at(2026, 12, 7, 7))).toEqual(at(2026, 12, 7, 9));
  });

  it('skips inactive days to the next active one', () => {
    // 2026-12-05 is a Saturday; the next active day is Monday 2026-12-07.
    expect(nextWindowOpening(DAY, at(2026, 12, 5, 12))).toEqual(at(2026, 12, 7, 9));
  });

  it('moves to the next day after the window has closed', () => {
    expect(nextWindowOpening(DAY, at(2026, 12, 7, 18))).toEqual(at(2026, 12, 8, 9));
  });

  it('returns null when no day is active', () => {
    expect(nextWindowOpening({ ...DAY, activeDays: [] }, at(2026, 12, 7, 7))).toBeNull();
  });
});

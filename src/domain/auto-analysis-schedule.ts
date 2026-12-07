/**
 * Time window of the scheduled automatic analysis (#29).
 *
 * Pure: no storage and no Thunderbird API. The scheduler decides whether to run
 * with `isWithinWindow`, and the queue view shows the next opening with
 * `nextWindowOpening`, so both read the same rule.
 */

export interface ScheduleWindow {
  /** "HH:MM" */
  startTime: string;
  /** "HH:MM". Earlier than startTime for a window that crosses midnight. */
  endTime: string;
  /** Days of the week, 0 = Sunday. */
  activeDays: readonly number[];
}

function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export function isWithinWindow(window: ScheduleWindow, now: Date): boolean {
  if (!window.activeDays.includes(now.getDay())) {
    return false;
  }
  const startMinutes = minutesOf(window.startTime);
  const endMinutes = minutesOf(window.endTime);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  if (startMinutes <= endMinutes) {
    return nowMinutes >= startMinutes && nowMinutes < endMinutes;
  }
  return nowMinutes >= startMinutes || nowMinutes < endMinutes;
}

/**
 * The next instant the window opens, at or after `now`. Returns `now` while the
 * window is open, and null when no day is active.
 */
export function nextWindowOpening(window: ScheduleWindow, now: Date): Date | null {
  if (isWithinWindow(window, now)) return now;
  if (window.activeDays.length === 0) return null;

  const [hours, minutes] = window.startTime.split(':').map(Number);
  for (let offset = 0; offset <= 7; offset++) {
    const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hours, minutes, 0, 0);
    if (candidate.getTime() > now.getTime() && window.activeDays.includes(candidate.getDay())) {
      return candidate;
    }
  }
  return null;
}

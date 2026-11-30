/*
 * Calendar dates (YYYY-MM-DD) for key_figures: checked, moved and compared as text, in UTC, so no time zone can move
 * a day. The accounting years and periods themselves always come from e-conomic; nothing here assumes they are
 * calendar years or months.
 */

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written as YYYY-MM-DD. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return year >= 1900 && month >= 1 && month <= 12 && day >= 1 && day <= lastDayOfMonth(year, month);
}

/** The number of days in a month (1-12). */
export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The date a number of days later (or earlier, when negative). */
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * The same date twelve months earlier. The last day of a month becomes the last day of the same month the year
 * before (2028-02-29 becomes 2027-02-28, and 2029-02-28 becomes 2028-02-29); any other day stays the same day.
 */
export function sameDateYearBefore(date: string): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const lastBefore = lastDayOfMonth(year - 1, month);
  const dayBefore = day === lastDayOfMonth(year, month) ? lastBefore : Math.min(day, lastBefore);
  return `${String(year - 1).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(dayBefore).padStart(2, '0')}`;
}

/** Today in Denmark, where e-conomic's dates are kept. */
export function todayInDenmark(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Copenhagen', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

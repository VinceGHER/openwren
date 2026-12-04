// The daily and weekly limits, from the tokens an account used on each of the last days.

export const utcDay = (now: Date) => now.toISOString().slice(0, 10);

/** The date `days` after (or, when negative, before) a YYYY-MM-DD date. */
export function shift(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return utcDay(date);
}

/** Usage rows are kept this many days: the week the limit looks at, and one to spare. */
export const KEEP_DAYS = 8;

export interface Limits {
  daily: number;
  weekly: number;
}

export interface Used {
  today: number;
  /** Today and the six days before it. */
  week: number;
}

export function used(rows: { day: string; tokens: number }[], today: string): Used {
  const first = shift(today, -6);
  let week = 0;
  let onToday = 0;
  for (const row of rows) {
    if (row.day < first || row.day > today) continue;
    week += row.tokens;
    if (row.day === today) onToday = row.tokens;
  }
  return { today: onToday, week };
}

/**
 * Null while the account may go on. Otherwise the first day it may again:
 * tomorrow for the daily limit; for the weekly one, the day enough earlier
 * usage has left the seven-day window.
 */
export function blockedUntil(rows: { day: string; tokens: number }[], today: string, limits: Limits): string | null {
  const now = used(rows, today);
  if (now.week >= limits.weekly) {
    for (let ahead = 1; ahead <= 7; ahead++) {
      const day = shift(today, ahead);
      if (used(rows, day).week < limits.weekly) return day;
    }
    return shift(today, 7);
  }
  return now.today >= limits.daily ? shift(today, 1) : null;
}

/** A whole number from a Worker variable, or the fallback when it is missing or not a number. */
export function setting(value: string | undefined, fallback: number): number {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

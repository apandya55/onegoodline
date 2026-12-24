/** Days, runs and rest days. Pure: everything is worked out from which days were kept, so there is nothing to repair. */

/** A reader's day ends at 3 in the morning, so finishing an essay in bed still counts for the evening it belongs to. */
const DAY_ENDS_AT_HOUR = 3;
export const REST_EVERY = 7;
export const REST_MAX = 2;

/** YYYY-MM-DD on the reader's own clock. */
export function readerDay(at: number, tz: string | null): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const { year, month, day, hour } = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  // The hour on the wall, not the hours since midnight: those differ on the nights the clocks change.
  return addDays(`${year}-${month}-${day}`, Number(hour) < DAY_ENDS_AT_HOUR ? -1 : 0);
}

export function addDays(day: string, by: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}

export interface Run {
  /** Days kept in the current run. A rest day holds the run without adding to it. */
  current: number;
  longest: number;
  /** Rest days in hand. */
  rest: number;
  /** Days still needed to earn the next one, or null when the reader holds as many as they can. */
  nextRestIn: number | null;
  /** Missed days that a rest day covered. */
  rested: Set<string>;
}

/**
 * Walks every day from the first kept one. Today is never counted as missed: it isn't over. Someone who flew back
 * over the date line may already have kept tomorrow, and that still counts.
 */
export function runOf(kept: Iterable<string>, today: string): Run {
  const days = new Set(kept);
  const rested = new Set<string>();
  let current = 0;
  let longest = 0;
  let rest = 0;
  let towards = 0;
  const sorted = [...days].sort();
  const last = [today, ...sorted.slice(-1)].sort()[1] ?? today;
  for (let d = sorted[0] ?? today; d <= last; d = addDays(d, 1)) {
    if (days.has(d)) {
      current++;
      longest = Math.max(longest, current);
      if (++towards >= REST_EVERY) {
        towards = 0;
        rest = Math.min(REST_MAX, rest + 1);
      }
    } else if (d !== today && current > 0) {
      if (rest > 0) {
        rest--;
        rested.add(d);
      } else {
        current = 0;
        towards = 0;
      }
    }
  }
  return { current, longest, rest, nextRestIn: rest >= REST_MAX ? null : REST_EVERY - towards, rested };
}

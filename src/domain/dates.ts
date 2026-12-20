/** Calendar-day helpers. Days are 'YYYY-MM-DD' strings compared in UTC. */

const DAY_MS = 86_400_000;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDay(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = DAY_RE.exec(value);
  if (!m) return false;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return date.toISOString().slice(0, 10) === value;
}

/** Converts an ISO date or datetime (or a Date) to its UTC calendar day. */
export function toDay(value: string | Date): string {
  if (typeof value === 'string' && isDay(value)) return value;
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date: ${String(value)}`);
  return date.toISOString().slice(0, 10);
}

/** Like toDay, but returns null for missing or unparseable input. */
export function toDayOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    return toDay(value);
  } catch {
    return null;
  }
}

function dayToUtcMs(day: string): number {
  const m = DAY_RE.exec(day);
  if (!m) throw new Error(`Expected YYYY-MM-DD, got ${day}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  return Math.round((dayToUtcMs(to) - dayToUtcMs(from)) / DAY_MS);
}

export function addDays(day: string, days: number): string {
  return new Date(dayToUtcMs(day) + days * DAY_MS).toISOString().slice(0, 10);
}

export function laterDay(a: string, b: string): string {
  return a >= b ? a : b;
}

export function earlierDay(a: string, b: string): string {
  return a <= b ? a : b;
}

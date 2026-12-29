import { canTellRunningTime, runningTime } from "./running-time";

/**
 * What a child watched on one day. `extra`: seconds a grown-up gave on top of the limit.
 * `unlocked`: free for the rest of the day, as Pier up to 1.6 wrote it for the parent PIN.
 */
export type CurfewRecord = { date: string; seconds: number; unlocked: boolean; extra?: number };

/** What the parent PIN gives when the time is up, as often as it is typed. */
const MORE_SECONDS = 30 * 60;

/** A device can start with an old date, before it has asked for the time. */
const SETTLING = 10 * 60_000;

/** A date as "2026-12-21". */
const keyOf = (day: Date) => `${day.getFullYear()}-${day.getMonth() + 1}-${day.getDate()}`;

/** "2026-12-21" as a number that grows with the days, or 0. */
function dayNumber(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return (year * 100 + month) * 100 + day || 0;
}

/** Noon of today, and the running time at which it is over. Pier forgets it when it closes. */
let open: { noon: Date; end: number } | null = null;

/** The clock may still be far behind, and no day is known yet that would tell. */
function settling(): boolean {
  const run = runningTime();
  if (run === null) return canTellRunningTime();
  return run < SETTLING || (!open && new Date().getFullYear() < 2026);
}

/** The midnight after this day began. Not always 24 hours after the last one. */
const midnightAfter = (day: Date): number => new Date(day).setHours(24, 0, 0, 0);

/**
 * Today, as Pier saw it on the clock when it started. From there on the running time counts the
 * days, so moving the date gives a child no new one. The clock decides where nothing can tell that.
 */
function todayKey(): string {
  const run = runningTime();
  const clock = new Date();
  if (run === null || settling()) {
    open = null;
    return keyOf(clock);
  }
  if (!open) {
    const end = run + midnightAfter(clock) - clock.getTime();
    open = { noon: new Date(clock.setHours(12, 0, 0, 0)), end };
  }
  while (run >= open.end) {
    const midnight = midnightAfter(open.noon);
    open.noon.setDate(open.noon.getDate() + 1);
    open.end += midnightAfter(open.noon) - midnight;
  }
  return keyOf(open.noon);
}

function storageKey(id: string): string {
  return `harbor.curfew.${id}`;
}

const freshDay = (): CurfewRecord => ({ date: todayKey(), seconds: 0, unlocked: false });

export function loadCurfew(id: string): CurfewRecord {
  try {
    const raw = localStorage.getItem(storageKey(id));
    if (!raw) return freshDay();
    const parsed = JSON.parse(raw) as Partial<CurfewRecord>;
    return curfewToday(id, {
      date: parsed.date ?? "",
      seconds: parsed.seconds ?? 0,
      unlocked: !!parsed.unlocked,
      extra: parsed.extra ?? 0,
    });
  } catch {
    return freshDay();
  }
}

/** Seconds left today of a limit in minutes, or Infinity without one. */
export function curfewLeft(rec: CurfewRecord, limit: number | null): number {
  if (!limit || rec.unlocked) return Infinity;
  return Math.max(0, limit * 60 + (rec.extra ?? 0) - rec.seconds);
}

/** 30 more minutes from now, today only. */
export function withMoreTime(rec: CurfewRecord, limit: number): CurfewRecord {
  return { ...rec, extra: Math.max(0, rec.seconds - limit * 60) + MORE_SECONDS };
}

/**
 * The same record while it is still that day, or a fresh one. Pier can stay open over midnight.
 * A date before the last one counted is still that day.
 */
export function curfewToday(id: string, rec: CurfewRecord): CurfewRecord {
  const today = todayKey();
  if (today === rec.date) return rec;
  if (dayNumber(today) > dayNumber(rec.date)) return freshDay();
  // Dated back now, the right date would be a new day in a minute.
  if (settling()) return rec;
  // The clock was ahead, and the child must not wait until that date comes.
  const back = { ...rec, date: today };
  saveCurfew(id, back);
  return back;
}

export function saveCurfew(id: string, rec: CurfewRecord): void {
  try {
    localStorage.setItem(storageKey(id), JSON.stringify(rec));
  } catch {
    return;
  }
}

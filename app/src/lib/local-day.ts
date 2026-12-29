/** Milliseconds until the next local day begins, a little past midnight and at least a second. */
export function msUntilNextLocalDay(date = new Date()): number {
  const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  return Math.max(1000, midnight.getTime() - date.getTime() + 100);
}

/** The first moment of the day `ms` falls in, local time. */
export function dayStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The start of the day `days` away from the one `ms` falls in. Days around a clock change are
 * 23 or 25 hours long, so adding 24 hours can land on the wrong one. */
export function dayFrom(ms: number, days: number): number {
  const d = new Date(ms);
  // Straight to that day's midnight: this day may have none, where the clocks change at midnight.
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

/** The start of the hour `ms` falls in on the local clock, which some zones offset by 30 or 45 minutes. */
export function hourStart(ms: number): number {
  const d = new Date(ms);
  // Not setMinutes(0): in the hour a clock change repeats, that can jump to the other one.
  return ms - (d.getMinutes() * 60_000 + d.getSeconds() * 1000 + d.getMilliseconds());
}

/** `hour` o'clock on the day `ms` falls in; an hour the clock skips gives the next one. */
export function hourOfDay(ms: number, hour: number): number {
  const d = new Date(ms);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}

/** The start of every hour of the day `ms` falls in: 23 or 25 of them when the clocks change. */
export function hoursOfDay(ms: number): number[] {
  const hours: number[] = [];
  for (let hour = 0; hour < 24; hour += 1) {
    const start = hourOfDay(ms, hour);
    if (start !== hours[hours.length - 1]) hours.push(start);
    const again = start + 3_600_000;
    if (new Date(again).getHours() === hour) hours.push(again);
  }
  return hours;
}

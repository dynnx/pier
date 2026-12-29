export function fmtClock(ms: number): string {
  const d = new Date(ms);
  let h = d.getHours();
  const m = d.getMinutes();
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${m.toString().padStart(2, "0")} ${ap}`;
}

export function fmtLeft(
  endMs: number,
  nowMs: number,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string | null {
  const ms = endMs - nowMs;
  if (ms <= 0) return null;
  const totalMin = Math.ceil(ms / 60_000);
  if (totalMin >= 60) {
    const h = Math.floor(totalMin / 60);
    const mm = totalMin % 60;
    return mm ? t("{h}h {m}m left", { h, m: mm }) : t("{h}h left", { h });
  }
  return t("{m}m left", { m: Math.max(1, totalMin) });
}

export function channelNumber(attrs: Record<string, string>): string | null {
  return attrs["tvg-chno"] || attrs["channel-number"] || attrs["chno"] || null;
}

const clocks = new Map<string, Intl.DateTimeFormat>();

/** The time of day as the chosen language writes it. */
export function clock(ms: number, locale: string): string {
  let format = clocks.get(locale);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
    clocks.set(locale, format);
  }
  return format.format(ms);
}

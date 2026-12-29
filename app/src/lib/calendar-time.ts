function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function toLocalDateISO(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  return `${y}-${m}-${day}`;
}

export function toLocalTimeLabel(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  const hour = d.getHours();
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  const period = hour >= 12 ? "PM" : "AM";
  return `${hour12}:${pad(d.getMinutes())} ${period}`;
}

/** A real air time, as the calendar here shows it. */
export function localDateTime(at: number): { date: string; time?: string; atMs: number } {
  const d = new Date(at);
  return { date: toLocalDateISO(d), time: toLocalTimeLabel(d) || undefined, atMs: at };
}

export function localDateTimeFromIso(iso: string | null | undefined): {
  date: string;
  time?: string;
  atMs?: number;
} {
  if (!iso) return { date: "" };
  if (!iso.includes("T")) return { date: iso.slice(0, 10) };
  const d = new Date(iso);
  // Midnight in London is how many lists write a day without a time.
  if (Number.isNaN(d.getTime())) return { date: iso.slice(0, 10) };
  if (d.getTime() % 86400000 === 0) return { date: d.toISOString().slice(0, 10) };
  return localDateTime(d.getTime());
}

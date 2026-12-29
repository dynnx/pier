/** A child's daily watch time, as every Pier offers it. */
export const DAILY_LIMITS: { label: string; v: number | null }[] = [
  { label: "No limit", v: null },
  { label: "30 min", v: 30 },
  { label: "1 hour", v: 60 },
  { label: "1½ hr", v: 90 },
  { label: "2 hr", v: 120 },
  { label: "3 hr", v: 180 },
];

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("Today goes to today's month, not to the day Pier was opened", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 31, 23, 0) });
  const page = readFileSync(new URL("../src/views/calendar.tsx", import.meta.url), "utf8");
  const body = /const goToday = \(\) => \{([\s\S]*?)\n  \};/.exec(page)?.[1];
  assert.ok(body);
  const shown: Record<string, number | null> = {};
  const goToday = new Function(
    "today",
    "setYear",
    "setMonth",
    "setWeekPick",
    `return () => {${body}\n}`,
  )(
    new Date(),
    (y: number) => (shown.year = y),
    (m: number) => (shown.month = m),
    () => {},
  );
  t.mock.timers.setTime(new Date(2027, 0, 1, 9, 0).getTime());
  goToday();
  assert.deepEqual(shown, { year: 2027, month: 0 });
});

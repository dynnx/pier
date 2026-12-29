import assert from "node:assert/strict";
import test from "node:test";
import { dayFrom, dayStart, hourOfDay, hoursOfDay, hourStart } from "../src/lib/local-day.ts";

function inZone(zone: string, run: () => void) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    run();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}
const at = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};

test("an hour starts on the local clock, also in zones off by 30 or 45 minutes", () => {
  for (const zone of [
    "Asia/Kolkata",
    "Asia/Kathmandu",
    "America/St_Johns",
    "America/Chicago",
    "UTC",
  ])
    inZone(zone, () => {
      assert.equal(at(hourStart(new Date(2026, 5, 10, 20, 50, 12, 7).getTime())), "6/10 20:00");
      assert.equal(at(hourStart(new Date(2026, 5, 10, 20, 0).getTime())), "6/10 20:00");
    });
});

test("days around a clock change are neither repeated nor skipped", () => {
  inZone("America/Chicago", () => {
    for (const [month, day] of [
      [2, 7],
      [9, 31],
    ]) {
      const now = new Date(2026, month, day, 15, 30).getTime();
      const days = [-1, 0, 1, 2, 3].map((n) => dayFrom(now, n));
      const wanted = [-1, 0, 1, 2, 3].map((n) => new Date(2026, month, day + n).getTime());
      assert.deepEqual(days, wanted);
      assert.deepEqual(days.map(dayStart), days, "each is the start of its day");
      assert.deepEqual(
        days.map((d) => at(hourOfDay(d, 20)).split(" ")[1]),
        Array(5).fill("20:00"),
      );
    }
  });
});

test("the hour a clock change repeats keeps its place", () => {
  inZone("America/Chicago", () => {
    const first = Date.UTC(2026, 10, 1, 6, 20);
    const second = Date.UTC(2026, 10, 1, 7, 20);
    assert.equal(hourStart(first), Date.UTC(2026, 10, 1, 6));
    assert.equal(hourStart(second), Date.UTC(2026, 10, 1, 7));
  });
});

test("a day whose midnight is skipped shifts no other day", () => {
  inZone("Africa/Cairo", () => {
    const changed = new Date(2026, 3, 24, 15).getTime();
    assert.equal(at(dayStart(changed)), "4/24 1:00");
    assert.equal(at(dayFrom(changed, 1)), "4/25 0:00");
    assert.equal(at(dayFrom(changed, -1)), "4/23 0:00");
    assert.equal(at(dayFrom(new Date(2026, 3, 23, 15).getTime(), 1)), "4/24 1:00");
  });
});

test("the hours of a day are its real ones, each once", () => {
  inZone("America/New_York", () => {
    const clock = (month: number, day: number) =>
      hoursOfDay(new Date(2026, month, day, 12).getTime()).map((ms) => new Date(ms).getHours());
    const all = Array.from({ length: 24 }, (_, hour) => hour);
    assert.deepEqual(clock(5, 10), all);
    assert.deepEqual(
      clock(2, 8),
      all.filter((hour) => hour !== 2),
    );
    assert.deepEqual(clock(10, 1), [0, 1, ...all.slice(1)]);
    const autumn = hoursOfDay(new Date(2026, 10, 1, 12).getTime());
    assert.equal(autumn[2] - autumn[1], 3_600_000, "the second 1:00 is an hour after the first");
  });
});

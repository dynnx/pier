import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_TITLES,
  carryOver,
  cleanChannel,
  lineupAt,
  slotAfter,
  slotAt,
  slotsBetween,
  type OwnChannel,
  type OwnItem,
} from "@/lib/own-channels/schedule";

const HOUR = 3_600_000;
const START = Date.UTC(2026, 9, 20, 18);
const film = (id: string, m: number): OwnItem => ({ i: id, t: "movie", n: id, m });
const show = (id: string, m: number, e: [number, number][]): OwnItem => ({
  i: id,
  t: "series",
  n: id,
  m,
  e,
});
const channel = (
  items: OwnItem[],
  order: "mixed" | "order" = "mixed",
  seed = 7,
  since = START,
): OwnChannel => ({
  id: "abc123",
  name: "Evenings",
  seed,
  count: false,
  source: { kind: "titles" },
  lineups: [{ since, order, items }],
  at: since,
});
const mixed = () =>
  channel([
    film("tt1", 100),
    film("tt2", 91),
    film("tt3", 133),
    show("tt4", 24, [
      [1, 2],
      [2, 3],
    ]),
    show("tt5", 47, [[1, 10]]),
  ]);
const label = (s: ReturnType<typeof slotAt>) =>
  s && `${s.start}|${s.item.i}|${s.season ?? ""}|${s.episode ?? ""}`;

test("two devices with the same channel show the same thing at the same time", () => {
  const a = mixed();
  const b = JSON.parse(JSON.stringify(mixed())) as OwnChannel;
  for (let h = 0; h < 24 * 40; h += 7)
    assert.equal(label(slotAt(a, START + h * HOUR + 17)), label(slotAt(b, START + h * HOUR + 17)));
  const other = { ...mixed(), seed: 8 };
  const line = (c: OwnChannel) =>
    slotsBetween(c, START, START + 48 * HOUR)
      .map((s) => s.item.i)
      .join();
  assert.notEqual(line(a), line(other));
});

test("slots follow each other without a gap, and a lookup agrees with the list", () => {
  for (const order of ["mixed", "order"] as const) {
    const c = channel(mixed().lineups[0].items, order);
    const slots = slotsBetween(c, START, START + 20 * 24 * HOUR);
    assert.equal(slots[0].start, START);
    for (let i = 1; i < slots.length; i++) assert.equal(slots[i].start, slots[i - 1].end);
    for (const s of slots) {
      assert.equal(s.end - s.start, s.item.m * 60_000);
      assert.equal(label(slotAt(c, s.start)), label(s));
      assert.equal(label(slotAt(c, s.end - 1)), label(s));
    }
    assert.equal(label(slotAfter(c, slots[4])), label(slots[5]));
  }
});

test("a show goes on with its next episode and starts again after the last one", () => {
  const eps = slotsBetween(mixed(), START, START + 30 * 24 * HOUR)
    .filter((s) => s.item.i === "tt4")
    .map((s) => `${s.season}x${s.episode}`);
  assert.deepEqual(eps.slice(0, 7), ["1x1", "1x2", "2x1", "2x2", "2x3", "1x1", "1x2"]);
});

test("in order plays every episode before the next title", () => {
  const c = channel([show("a", 20, [[1, 2]]), film("b", 60), show("c", 30, [[3, 2]])], "order");
  assert.deepEqual(
    slotsBetween(c, START, START + 4 * HOUR).map(
      (s) => `${s.item.i}${s.season ?? ""}${s.episode ?? ""}`,
    ),
    ["a11", "a12", "b", "c31", "c32", "a11", "a12", "b"],
  );
});

test("nothing comes twice in a row once there are three titles", () => {
  for (let seed = 1; seed < 60; seed++) {
    const c = channel([film("a", 60), film("b", 70), film("c", 80)], "mixed", seed);
    const ids = slotsBetween(c, START, START + 20 * 24 * HOUR).map((s) => s.item.i);
    for (let i = 1; i < ids.length; i++) assert.notEqual(ids[i], ids[i - 1]);
  }
});

test("a clock change or another time zone moves nothing", () => {
  // Europe leaves summer time on 2026-10-25 and the US on 2026-11-01.
  const zones = ["Europe/Berlin", "America/New_York", "Asia/Kolkata", "UTC"];
  const before = process.env.TZ;
  const seen = zones.map((zone) => {
    process.env.TZ = zone;
    return slotsBetween(mixed(), START, START + 15 * 24 * HOUR)
      .map(label)
      .join();
  });
  if (before === undefined) delete process.env.TZ;
  else process.env.TZ = before;
  assert.equal(new Set(seen).size, 1);
});

test("a channel made on a device whose clock runs ahead has a programme at once", () => {
  const c = mixed();
  const all = slotsBetween(c, START - 90 * HOUR, START + 30 * HOUR);
  for (let i = 1; i < all.length; i++) assert.equal(all[i].start, all[i - 1].end, "no gap");
  assert.ok(all.every((s) => s.item.t === "movie" || (s.episode ?? 0) >= 1));
  const early = slotAt(c, START - 3 * HOUR)!;
  assert.ok(early.start <= START - 3 * HOUR && early.end > START - 3 * HOUR);
  const changed = carryOver(c, START - 3 * HOUR, { order: "mixed", items: c.lineups[0].items });
  assert.equal(changed.since, early.end);
});

test("with nothing in it there is no programme", () => {
  assert.equal(slotAt(channel([]), START + 5), null);
  assert.deepEqual(slotsBetween(channel([]), START, START + HOUR), []);
  assert.deepEqual(slotsBetween(channel([show("x", 20, [])]), START, START + HOUR), []);
});

test("a change starts when the running title is over and shows go on where they were", () => {
  const c = mixed();
  const now = START + 50 * HOUR;
  const running = slotAt(c, now)!;
  const next = carryOver(c, now, {
    order: "mixed",
    items: [...c.lineups[0].items.filter((i) => i.i !== "tt1"), film("tt9", 80)],
  });
  assert.equal(next.since, running.end);
  const changed: OwnChannel = { ...c, lineups: [...c.lineups, next] };
  assert.equal(label(slotAt(changed, now)), label(running));
  assert.equal(slotAt(changed, running.end)!.start, running.end);
  assert.equal(lineupAt(changed, running.end), next);
  const heard = slotsBetween(c, START, running.end).filter((s) => s.item.i === "tt5");
  const after = slotsBetween(changed, running.end, running.end + 72 * HOUR).find(
    (s) => s.item.i === "tt5",
  )!;
  assert.equal(after.episode, (heard.length % 10) + 1);
  assert.ok(
    !slotsBetween(changed, running.end, running.end + 200 * HOUR).some((s) => s.item.i === "tt1"),
  );
});

test("in order goes on after the running title too", () => {
  const items = [show("a", 20, [[1, 9]]), film("b", 60)];
  const c = channel(items, "order");
  const now = START + 50 * 60_000;
  const next = carryOver(c, now, { order: "order", items: [...items, film("z", 90)] });
  const s = slotAt({ ...c, lineups: [...c.lineups, next] }, next.since)!;
  assert.equal(`${s.item.i}${s.season}${s.episode}`, "a14");
});

test("what another device sent is checked before it is used", () => {
  assert.equal(cleanChannel(null), null);
  assert.equal(cleanChannel({ id: "abc123", name: "x" }), null);
  const c = cleanChannel(JSON.parse(JSON.stringify(mixed())))!;
  assert.deepEqual(c, mixed());
  const bad = cleanChannel({
    ...mixed(),
    lineups: [
      {
        since: START,
        order: "weird",
        items: [
          { i: "tt1", t: "movie", n: "ok", m: 90 },
          { i: "tt2", t: "movie", n: "no time", m: 0 },
          { i: "tt3", t: "series", n: "no episodes", m: 20 },
          { i: 4, t: "movie", n: "x", m: 20 },
          { i: "tt5", t: "movie", n: "poster", m: 20, p: "javascript:alert(1)" },
        ],
      },
    ],
  })!;
  assert.equal(bad.lineups[0].order, "mixed");
  assert.deepEqual(
    bad.lineups[0].items.map((i) => i.i),
    ["tt1", "tt5"],
  );
  assert.equal(bad.lineups[0].items[1].p, undefined);
});

test("thousands of titles stay quick and are kept to what a channel takes", () => {
  const items = Array.from({ length: 4000 }, (_, i) =>
    i % 3
      ? film(`tt${i}`, 90 + (i % 40))
      : show(`tt${i}`, 45, [
          [1, 500],
          [2, 900],
        ]),
  );
  const cleaned = cleanChannel(channel(items))!;
  assert.equal(cleaned.lineups[0].items.length, MAX_TITLES);
  const t0 = performance.now();
  for (const order of ["mixed", "order"] as const) {
    const c = channel(cleaned.lineups[0].items, order);
    slotsBetween(c, START + 9000 * HOUR, START + 9000 * HOUR + 7 * 24 * HOUR);
    slotAt(c, START + 24 * 365 * 5 * HOUR);
  }
  assert.ok(performance.now() - t0 < 400);
});

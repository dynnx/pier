import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { hookHarness, flushPromises } from "./helpers/hook-harness";
import { applyHomeRowCustomization, resetHomeRows } from "../src/lib/home-customization";
import { tileCustomization } from "../src/lib/home-tiles";
import * as defaults from "../src/lib/home-defaults";
import { MOOD_MORE_ROW, MOOD_ROW } from "../src/lib/home-defaults";
import { homeMoment, moodsFor, shortEnough, type Moment } from "../src/lib/home-moods";
import * as moods from "../src/lib/home-moods";

// 2026-12-21 is a Monday. All times are the computer's own.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);
const key = ({ time, weekend }: Moment) => `${weekend ? "weekend " : ""}${time}`;

test("the time of day follows the clock, and a night belongs to the day before", () => {
  assert.equal(key(homeMoment(at(21, 4, 59))), "weekend late"); // Sunday night going on
  assert.equal(key(homeMoment(at(21, 5))), "morning");
  assert.equal(key(homeMoment(at(21, 11))), "afternoon");
  assert.equal(key(homeMoment(at(21, 17))), "evening");
  assert.equal(key(homeMoment(at(21, 22))), "late");
  assert.equal(key(homeMoment(at(22, 1))), "late");
});

test("the weekend starts on Friday evening and ends with Sunday", () => {
  assert.equal(key(homeMoment(at(25, 16, 59))), "afternoon");
  assert.equal(key(homeMoment(at(25, 17))), "weekend evening");
  assert.equal(key(homeMoment(at(26, 0, 30))), "weekend late");
  assert.equal(key(homeMoment(at(27, 9))), "weekend morning");
  assert.equal(key(homeMoment(at(28, 9))), "morning");
});

test("every moment has two different rows, family in the afternoon and short things late", () => {
  for (const time of ["morning", "afternoon", "evening", "late"] as const)
    for (const weekend of [false, true]) {
      const pair = moodsFor({ time, weekend, day: 1 });
      assert.equal(pair.length, 2);
      assert.notEqual(pair[0].id, pair[1].id);
      if (time === "late") assert.ok(pair.some((mood) => (mood.longest ?? 999) <= 30));
      if (time === "afternoon") assert.equal(pair[0].id, "family");
    }
});

test("a length that is not known is never called short", () => {
  const mood = { longest: 30 };
  assert.equal(shortEnough({ runtime: "28 min" }, mood), true);
  assert.equal(shortEnough({ runtime: "31 min" }, mood), false);
  assert.equal(shortEnough({ runtime: "1h 28min" }, mood), false);
  assert.equal(shortEnough({}, mood), false);
  assert.equal(shortEnough({}, {}), true);
});

test("both rows have a place on Home and go to the end of an order saved before them", () => {
  const rows = ["a", MOOD_ROW, MOOD_MORE_ROW, defaults.BECAUSE_ROW].map((rowKey) => ({
    key: rowKey,
    type: "movie",
    name: rowKey,
    page: 1,
    hasMore: false,
    metas: Array.from({ length: 8 }, (_, i) => ({
      id: `${rowKey}${i}`,
      type: "movie",
      name: `${rowKey} ${i}`,
    })),
  })) as any[];
  const keys = (list: any[]) => list.map((row) => row.key);
  assert.deepEqual(keys(defaults.orderHomeDefaults(rows)).slice(0, 3), [
    defaults.BECAUSE_ROW,
    MOOD_ROW,
    MOOD_MORE_ROW,
  ]);
  assert.equal(defaults.dropHomeRepeats(rows, resetHomeRows()).length, 4);
  const old = { ...resetHomeRows(), order: ["a"], hidden: [MOOD_MORE_ROW] };
  assert.deepEqual(keys(applyHomeRowCustomization(rows, old)).slice(0, 2), ["a", MOOD_ROW]);
  assert.ok(!keys(applyHomeRowCustomization(rows, old)).includes(MOOD_MORE_ROW));
  assert.ok(tileCustomization(resetHomeRows(), []).hidden.includes(MOOD_ROW));
});

const none: any[] = [];
function setup(start: Date, hideAnime = (rows: any[]) => rows) {
  const state = { now: start.getTime(), asked: [] as string[], fail: false };
  const seen = new Map<string, () => void>();
  const doc = {
    visibilityState: "visible",
    addEventListener: (name: string, fn: () => void) => seen.set(name, fn),
    removeEventListener: (name: string) => seen.delete(name),
  };
  class Clock extends Date {
    constructor(...args: any[]) {
      super(...((args.length ? args : [state.now]) as [number]));
    }
    static now() {
      return state.now;
    }
  }
  const hook = hookHarness(
    "src/views/home/hooks/use-mood-rows.ts",
    "useMoodRows",
    {
      "@/lib/anime-hide": { useHideAnimeRows: hideAnime },
      "@/lib/feed/exclude": { buildExclusionSets: () => ({}), isExcluded: () => false },
      "@/lib/feed/preferences": {
        getDownvotedIds: () => new Set(),
        subscribePrefs: () => () => {},
      },
      "@/lib/feed/skipped": { isQueueItemHidden: () => false },
      "@/lib/home-defaults": defaults,
      "@/lib/home-finished": {
        leftToWatch: (titles: any[], own: any[], leaveOut: any) =>
          titles.filter((m) => !leaveOut(m)),
      },
      "@/lib/home-moods": {
        ...moods,
        loadMood: async (mood: any) => {
          state.asked.push(mood.id);
          if (state.fail) return [];
          return Array.from({ length: 8 }, (_, i) => ({
            id: `${mood.id}${i}`,
            type: "movie",
            name: `${mood.id} ${i}`,
          }));
        },
      },
      "@/lib/i18n": { useT: () => t },
      "@/lib/settings": { useSettings: () => settings },
    },
    { document: doc, Date: Clock },
  );
  const renderOnce = (more = {}) =>
    hook.render(none, {
      listed: true,
      wanted: [true, true],
      active: true,
      resetTick: 0,
      watched,
      ...more,
    });
  const render = async (more = {}) => {
    let out: any;
    for (let i = 0; i < 4; i++) {
      out = hook.render(none, {
        listed: true,
        wanted: [true, true],
        active: true,
        resetTick: 0,
        watched,
        ...more,
      });
      await flushPromises();
    }
    return out.map((row: any) => `${row.name}:${row.metas.length}`);
  };
  const show = (on: boolean) => {
    doc.visibilityState = on ? "visible" : "hidden";
    seen.get("visibilitychange")?.();
  };
  return { state, render, renderOnce, show, unmount: () => hook.unmount() };
}
const t = (text: string) => text;
const settings = { settings: { tmdbKey: "", region: "US", uiLanguage: "en" } };
const watched = (meta: any) => meta.id.endsWith("0");
const MIN = 60_000;

test("the rows stay as they are while Home is open, whatever the clock does", async () => {
  const { state, render, unmount } = setup(at(21, 16, 50));
  const before = await render();
  assert.ok(
    before.every((row: string) => row.endsWith(":7")),
    "watched titles are left out",
  );
  state.now += 60 * MIN;
  assert.deepEqual(await render(), before);
  unmount();
});

test("a short look at a title keeps the rows; opening Home anew later changes them", async () => {
  const { state, render, unmount } = setup(at(21, 16, 55));
  const before = await render();
  await render({ active: false });
  state.now += 6 * MIN;
  assert.deepEqual(await render(), before);
  await render({ active: false });
  state.now += 20 * MIN;
  assert.notDeepEqual(await render(), before);
  unmount();
});

test("a window that was away for a while, and Home pressed again, count as opened anew", async () => {
  const { state, render, show, unmount } = setup(at(21, 10, 30));
  const morning = await render();
  show(false);
  state.now += 60 * MIN;
  show(true);
  const noon = await render();
  assert.notDeepEqual(noon, morning);
  state.now += 7 * 60 * MIN;
  assert.deepEqual(await render(), noon);
  assert.notDeepEqual(await render({ resetTick: 1 }), noon);
  unmount();
});

test("titles that arrive while another page is open are there on the way back", async () => {
  const { render, renderOnce, unmount } = setup(at(21, 12));
  renderOnce();
  renderOnce({ active: false });
  await flushPromises();
  assert.ok((await render()).every((row: string) => row.endsWith(":7")));
  unmount();
});

test("a row that is all hidden anime does not lend its name to the other one", async () => {
  const { render, unmount } = setup(at(21, 12), (rows) =>
    rows.filter((row) => !row.metas[0]?.id.startsWith("family")),
  );
  const [first, second] = await render();
  assert.match(first, /:0$/);
  assert.match(second, /:7$/);
  unmount();
});

test("hidden rows ask nothing, a child has none, and a lost connection is tried again", async () => {
  const { state, render, unmount } = setup(at(21, 12));
  assert.equal((await render({ wanted: [false, false] })).length, 2);
  assert.deepEqual(await render({ listed: false, wanted: [false, false] }), []);
  assert.deepEqual(state.asked, []);
  state.fail = true;
  assert.ok((await render()).every((row: string) => row.endsWith(":0")));
  state.fail = false;
  await render({ active: false });
  assert.ok((await render()).every((row: string) => row.endsWith(":7")));
  unmount();
});

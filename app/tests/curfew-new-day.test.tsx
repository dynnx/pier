import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { mock } from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";

import type { CastTimeHouse } from "../src/lib/cast-time.ts";

const dom = new JSDOM("", { url: "https://fixture.invalid" });
mock.timers.enable({ apis: ["setInterval", "Date"], now: new Date(2026, 11, 21, 20, 0) });
Object.assign(dom.window, {
  setInterval: (run: () => void, ms: number) => setInterval(run, ms),
  clearInterval: (id: NodeJS.Timeout) => clearInterval(id),
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const curfew = await import("../src/lib/curfew.ts");
const child = {
  id: "kid",
  name: "Kid",
  kid: { age: 7, curfewMinutes: 1, parentPinHash: null as string | null },
};
const other = { ...child, id: "other" };
let house: CastTimeHouse;
let playing = true;
let stopped = 0;
const parts: Record<string, unknown> = {
  "@/components/icons/harbor-mark": { HarborMark: () => null },
  "@/lib/curfew": curfew,
  "@/lib/running-time": { lookAtRunningTime: async () => {} },
  "@/lib/cast-time-source": {
    castTime: () => ({ tick: (now: CastTimeHouse) => void (house = now) }),
  },
  "@/lib/i18n": { useT: () => (text: string) => text, useUiLanguage: () => "en" },
  "@/lib/grown-up-pin": {
    moreTimePin: (_: unknown, one: typeof child) =>
      one.kid.parentPinHash ? { names: [], parent: true, verify: async () => true } : null,
  },
  "@/lib/nuvio/nuvio-profiles": { nuvioPinsCheck: () => null },
  "@/components/parental-pin-modal": { ParentalPinModal: () => null },
  "@/lib/big-picture": { useBigPicture: () => ({ active: false }) },
  "@/lib/big-picture-window": { useBigPictureWindow: () => false, WINDOW_RING_CSS: "" },
  "@/lib/use-pin-wait": { pinWaitText: () => "", usePinWait: () => [0, () => {}] },
  "@/lib/profiles": {
    useProfiles: () => ({ activeProfile: child, profiles: [child, other], openPicker: () => {} }),
  },
  "@/lib/view": {
    useView: () => ({ player: playing ? {} : null, exitPlayer: () => stopped++ }),
  },
};
const source = readFileSync(new URL("../src/components/curfew-guard.tsx", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: 9 },
});
const real = createRequire(import.meta.url);
const loaded = { exports: {} as { CurfewGuard: React.FC } };
new Function("require", "module", "exports", outputText)(
  (name: string) => parts[name] ?? real(name),
  loaded,
  loaded.exports,
);
const { CurfewGuard } = loaded.exports;

const TODAY = "2026-12-21";
const TOMORROW = "2026-12-22";
const kept = () => JSON.parse(localStorage.getItem("harbor.curfew.kid") ?? "null");
const isLocked = () => document.body.textContent!.includes("Time's up!");
/** Watches for some seconds, or waits for as long when nothing plays. */
const pass = async (seconds: number) => {
  for (let i = 0; i < seconds; i++) await act(async () => mock.timers.tick(1000));
};
async function withGuard(run: (draw: () => Promise<void>) => Promise<void>) {
  const root = createRoot(document.createElement("div"));
  const draw = () => act(async () => root.render(<CurfewGuard />));
  try {
    await draw();
    await run(draw);
  } finally {
    await act(async () => root.unmount());
  }
}
const night = (record: object) => {
  mock.timers.setTime(new Date(2026, 11, 21, 23, 59, 30).getTime());
  localStorage.setItem("harbor.curfew.kid", JSON.stringify({ date: TODAY, ...record }));
};

test("the time is up today, and there is new time tomorrow while Pier stays open", async () => {
  night({ seconds: 58, unlocked: false });
  await withGuard(async (draw) => {
    await pass(3);
    assert.ok(isLocked());
    assert.equal(stopped, 1);
    playing = false;
    await draw();
    await pass(90);
    assert.ok(!isLocked(), "a new day");
  });
});

test("a grown-up's PIN of yesterday doesn't open today", async () => {
  playing = true;
  night({ seconds: 500, unlocked: true });
  await withGuard(async () => {
    await pass(20);
    assert.ok(!isLocked());
    await pass(80);
    assert.deepEqual([kept().date, kept().unlocked], [TOMORROW, false]);
    assert.ok(isLocked());
  });
});

test("a film on another screen counts for the child who sent it there, and the time ends with it", async () => {
  playing = false;
  night({ seconds: 50, unlocked: false });
  localStorage.setItem(
    "harbor.curfew.other",
    JSON.stringify({ date: TODAY, seconds: 20, unlocked: false }),
  );
  await withGuard(async () => {
    await pass(1);
    assert.deepEqual(
      [house.child, house.watching, house.left("kid"), house.left("other")],
      ["kid", null, 10, 40],
    );
    await act(async () => house.count("other", 15));
    assert.equal(house.left("other"), 25);
    assert.ok(!isLocked());
    await act(async () => house.count("kid", 10));
    assert.ok(isLocked());
    assert.equal(kept().seconds, 60);
    await pass(1);
    assert.equal(house.left("kid"), 0);
  });
});

test("the parent PIN gives 30 more minutes, as often as it is typed, and not the rest of the day", async () => {
  playing = true;
  night({ seconds: 60, unlocked: false });
  mock.timers.setTime(new Date(2026, 11, 21, 18, 0).getTime());
  child.kid.parentPinHash = "0".repeat(64);
  const typePin = () =>
    act(async () => {
      // React was loaded before there was a page, so it hears no real typing here.
      const field = document.querySelector("input")! as unknown as Record<string, never>;
      const props = Object.keys(field).find((key) => key.startsWith("__reactProps"))!;
      (field[props] as { onChange: (event: object) => void }).onChange({
        target: { value: "2468" },
      });
    });
  try {
    await withGuard(async () => {
      for (const given of [1, 2]) {
        assert.ok(isLocked());
        assert.match(document.body.textContent!, /parent PIN for 30 more minutes/);
        await typePin();
        assert.ok(!isLocked(), `time ${given}`);
        await pass(30 * 60 - 1);
        assert.ok(!isLocked(), "one second left");
        await pass(1);
        assert.equal(kept().seconds, 60 + given * 30 * 60);
      }
      assert.ok(isLocked());
    });
    // Closing Pier gives nothing back, and the day after starts with the usual time.
    assert.equal(curfew.curfewLeft(curfew.loadCurfew("kid"), 1), 0);
    mock.timers.setTime(new Date(2026, 11, 22, 8, 0).getTime());
    assert.equal(curfew.curfewLeft(curfew.loadCurfew("kid"), 1), 60);
  } finally {
    child.kid.parentPinHash = null;
  }
});

test("more time counts from now, also where the limit is shorter by then, and an update takes none back", () => {
  const over = { date: TODAY, seconds: 5000, unlocked: false };
  assert.equal(curfew.curfewLeft(curfew.withMoreTime(over, 30), 30), 1800);
  assert.equal(curfew.curfewLeft({ ...over, unlocked: true }, 30), Infinity);
});

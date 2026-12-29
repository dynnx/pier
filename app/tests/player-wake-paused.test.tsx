import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new JSDOM('<div id="root"></div>', {
  url: "https://fixture.invalid",
  pretendToBeVisual: true, // a page in sight: a hidden one waits longer (BUG 471)
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Event: dom.window.Event,
  EventTarget: dom.window.EventTarget,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
  React,
});
const { useWakeReconnect } = await import("../src/views/player/hooks/use-wake-reconnect.ts");
const { emptySnapshot } = await import("../src/lib/player/bridge.ts");

/** Sleeps for a minute with a film in this state, and gives what is opened afterwards. */
async function wakeUp(context: TestContext, status: "playing" | "paused") {
  const loads: { startPaused?: boolean; startAtSec?: number }[] = [];
  let tick = () => {};
  let now = 1_000_000;
  context.mock.method(Date, "now", () => now);
  context.mock.method(window, "setInterval", (run: () => void) => ((tick = run), 1));
  const bridge = { load: async (source: object) => void loads.push(source) };
  const params = {
    bridgeRef: { current: bridge },
    src: { url: "https://films.example/a.mkv", meta: { id: "tt1", type: "movie", name: "A" } },
    snap: { ...emptySnapshot, status, durationSec: 5000 },
  } as unknown as Parameters<typeof useWakeReconnect>[0];
  const root = createRoot(document.getElementById("root")!);
  const Player = () => (useWakeReconnect(params), null);
  await act(async () => root.render(<Player />));
  now += 60_000;
  tick();
  await act(async () => root.unmount());
  context.mock.restoreAll();
  return loads;
}

test("a paused film stays paused after the device slept (BUG 364)", async (context) => {
  assert.deepEqual(
    (await wakeUp(context, "paused")).map((one) => one.startPaused),
    [true],
  );
  assert.deepEqual(
    (await wakeUp(context, "playing")).map((one) => one.startPaused),
    [false],
  );
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

// A streamed next episode goes through the source picker, so each one gets a new player. The
// count began again with every player and "Are you still watching?" never came.
const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { useStillWatching } = await import("../src/views/player/hooks/use-still-watching");

const episode = (n: number) => ({ season: 1, episode: n }) as never;
async function player(use: (hook: ReturnType<typeof useStillWatching>) => void) {
  let hook!: ReturnType<typeof useStillWatching>;
  function Player() {
    hook = useStillWatching({ enabled: true, threshold: 3, onContinue() {}, onStop() {} });
    return null;
  }
  const root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<Player />));
  await act(async () => use(hook));
  await act(async () => root.unmount());
}
async function watch(n: number): Promise<boolean> {
  let asked = false;
  await player((hook) => {
    asked = hook.gateAdvance(episode(n));
    if (asked) hook.continueWatching();
  });
  return asked;
}

test("the question comes after three episodes, each in its own player", async () => {
  const asked: boolean[] = [];
  for (let n = 2; n <= 7; n++) asked.push(await watch(n));
  assert.deepEqual(asked, [false, false, true, false, false, true]);
});

test("a press in between means someone is there", async () => {
  const asked: boolean[] = [];
  for (const press of ["keydown", "pointerdown", "harbor:remote-open"]) {
    asked.push(await watch(1), await watch(2));
    dom.window.dispatchEvent(new dom.window.Event(press));
  }
  assert.deepEqual(asked, [false, false, false, false, false, false]);
});

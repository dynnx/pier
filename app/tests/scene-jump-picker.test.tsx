import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><div id=root></div>", { url: "http://localhost/" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
});
const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { sceneJumpWaits, setSceneJump } = await import("../src/lib/player/scene-search-state.ts");
const { useSceneJumpWatch } = await import("../src/views/play-picker/use-scene-jump-watch.ts");

const to = { shows: ["tt1"], season: 1, episode: 4, sec: 77 };
const Picker = () => (useSceneJumpWatch(1, 4), null);
const later = () => new Promise((done) => setTimeout(done, 10));

test("the jump waits while the picker is open and as the player follows, not after leaving", async () => {
  const root = createRoot(document.getElementById("root")!);
  const show = async (what: React.ReactNode) => {
    await React.act(async () => root.render(<React.StrictMode>{what}</React.StrictMode>));
    await later();
  };
  setSceneJump(to);
  await show(<Picker />);
  assert.ok(sceneJumpWaits(to), "mounted twice, still open");
  await show(<div data-harbor-player />);
  assert.ok(sceneJumpWaits(to), "the player takes it from here");
  await show(<Picker />);
  await show(null);
  assert.ok(!sceneJumpWaits(to), "left without playing");
  await React.act(async () => root.unmount());
});

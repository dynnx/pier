import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { afterEach, beforeEach } from "node:test";
import { act, renderElement } from "./helpers/picker-dom";

/** Players that load nothing, and a Subling that only says which channel it is on. */
const STANDINS: Record<string, string> = {
  "hls.js": `export default class Hls {
    static isSupported = () => true; static Events = { MANIFEST_PARSED: "parsed", ERROR: "error" };
    static ErrorDetails = {}; static ErrorTypes = {};
    constructor() { (globalThis.players ??= []).push(this); Object.assign(this, { levels: [], audioTracks: [], audioTrack: 0, nextLevel: -1, autoLevelEnabled: true, latestLevelDetails: null, liveSyncPosition: null }, globalThis.stream ?? {}); }
    on(){} loadSource(url){ this.url = url } attachMedia(video){ this.video = video } startLoad(){} destroy(){ this.dead = true } }`,
  "mpegts.js": `export default { isSupported: () => false, Events: {} };`,
  "@/components/player/subling-layer": `import { useEffect, createElement } from "react";
    export function SublingLayer(p) {
      useEffect(() => { const id = p.src.meta.id; (globalThis.sublings ??= []).push("on " + id); return () => globalThis.sublings.push("off " + id); }, []);
      return createElement("div", { "data-subling": p.src.url, "data-child": String(p.child), "data-others": String(p.tile?.otherStreams) });
    }`,
};
registerHooks({
  resolve: (name, context, next) =>
    STANDINS[name]
      ? {
          url: name.startsWith("@")
            ? new URL("./fake-subling-layer.mjs", import.meta.url).href
            : `data:text/javascript,${encodeURIComponent(STANDINS[name])}`,
          format: "module",
          shortCircuit: true,
        }
      : next(name, context),
  load: (url, context, next) =>
    url.endsWith("/fake-subling-layer.mjs")
      ? {
          format: "module",
          source: STANDINS["@/components/player/subling-layer"],
          shortCircuit: true,
        }
      : next(url, context),
});

const g = globalThis as any;
Object.assign(window.HTMLMediaElement.prototype, {
  play: async function (this: any) {
    if (this.stopped !== false) {
      this.stopped = false;
      this.dispatchEvent(new window.Event("play"));
      this.dispatchEvent(new window.Event("playing"));
    }
  },
  pause: function (this: any) {
    if (this.stopped === false) {
      this.stopped = true;
      this.dispatchEvent(new window.Event("pause"));
    }
  },
  load() {},
});
Object.defineProperty(window.HTMLMediaElement.prototype, "paused", {
  get() {
    return this.stopped !== false;
  },
});
let system = "macos";
Object.assign(window, {
  __TAURI_OS_PLUGIN_INTERNALS__: {
    get platform() {
      return system;
    },
  },
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    invoke: async () => null,
    transformCallback: () => 1,
  },
  isTauri: true,
});
g.isTauri = true;

const { useState } = await import("react");
const { MultiviewView } = await import("../src/views/multiview");
const { queueForMultiview } = await import("../src/lib/multiview/store");
const screen = await import("../src/lib/fullscreen-state");
const { useKeyboardNavigation } = await import("../src/lib/keyboard-navigation");
const { consumeBack } = await import("../src/lib/back-intercept");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites");
const clock = await import("../src/lib/player/playback-clock");
Object.assign(globalThis, {
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  HTMLInputElement: window.HTMLInputElement,
  HTMLSelectElement: window.HTMLSelectElement,
});
document.hasFocus = () => true;

const wait = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));
const tiles = () => [...document.querySelectorAll<HTMLElement>("[data-multiview-tile]")];
const video = (at: number) => tiles()[at].querySelector("video")! as any;
const bars = () => tiles().map((one) => !!one.querySelector("[data-tile-controls]"));
const bar = () => document.querySelector<HTMLElement>("[data-tile-controls]")!;
const hidden = () => bar().hasAttribute("data-away");
const button = (label: string, root: ParentNode = bar()) =>
  root.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const click = (el: Element | null | undefined) =>
  act(() => el!.dispatchEvent(new window.MouseEvent("click", { bubbles: true, detail: 1 })));
const press = async (label: string, root?: ParentNode) => {
  assert.ok(button(label, root), `there is a "${label}" button`);
  await click(button(label, root));
  await wait(20);
};
const choose = async (at: number) => {
  await click(video(at));
  await wait(20);
};
const key = (name: string, more: KeyboardEventInit = {}) =>
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(
      new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more }),
    );
  });
const sounds = () => tiles().map((_, at) => !video(at).muted);
const full = () => tiles().findIndex((one) => one.hasAttribute("data-full"));
const sublings = () =>
  [...document.querySelectorAll("[data-subling]")].map((one) => one.getAttribute("data-subling"));
const row = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menu"] button')].find((one) =>
    one.textContent!.includes(text),
  );
const address = (at: number) => `https://fixture.invalid/${at}.m3u8`;

let page: { unmount: () => Promise<void> } | null = null;
let setActive: (on: boolean) => void;
function Shell() {
  // As in the app, where it hears every key first.
  useKeyboardNavigation({ onBack: () => consumeBack() || true });
  const [active, set] = useState(true);
  setActive = set;
  return (
    <FavoritesProvider>
      <MultiviewView
        channels={[]}
        epg={null}
        active={active}
        sources={[]}
        playlists={new Map()}
        loading={false}
      />
    </FavoritesProvider>
  );
}
async function open(count: number, layout = "2x2", settings: object = {}, volume?: string) {
  page = await renderElement(<div />);
  await page.unmount();
  for (let at = 0; at < count; at++)
    queueForMultiview({ name: `Channel ${at}`, url: address(at) });
  const clear = localStorage.clear;
  Object.getPrototypeOf(localStorage).clear = function () {
    clear.call(this);
    this.setItem("harbor.multiview.layout", layout);
    if (volume != null) this.setItem("harbor.multiview.volume", volume);
  };
  page = await renderElement(<Shell />, { "harbor.settings": settings });
  Object.getPrototypeOf(localStorage).clear = clear;
  await act(() => tiles().forEach((_, at) => video(at).play()));
  await wait(20);
}
const LEVELS = [
  { height: 480, bitrate: 1 },
  { height: 720, bitrate: 2 },
  { height: 1080, bitrate: 3 },
];

beforeEach(() => {
  g.stream = {};
  g.players = [];
  g.sublings = [];
  system = "macos";
});
afterEach(async () => {
  await page?.unmount();
  page = null;
  clock.setPlaybackStatus("idle");
  screen.setWindowFullscreen(false);
  await wait(20);
});

test("a click brings the controls to that tile, with its sound, and to no other", async () => {
  await open(4);
  assert.deepEqual(bars(), [false, false, false, false]);
  await choose(2);
  assert.deepEqual(bars(), [false, false, true, false]);
  assert.deepEqual(sounds(), [false, false, true, false]);
  assert.equal(video(2).paused, false, "choosing a picture does not stop it");
  await choose(0);
  assert.deepEqual(bars(), [true, false, false, false]);
  for (const label of ["Change channel", "Mute", "Enter fullscreen", "Close cell"])
    assert.ok(button(label, tiles()[0].querySelector("[data-tile-bar]")!), `${label} is still there`);
});

test("play and pause belong to the chosen tile only, and it stays as it was", async () => {
  await open(4);
  await choose(1);
  await press("Pause");
  assert.deepEqual(
    tiles().map((_, at) => video(at).paused),
    [false, true, false, false],
  );
  await wait(3200);
  assert.equal(hidden(), false, "over a standing picture they stay");
  await choose(3);
  assert.equal(video(1).paused, true);
  assert.ok(button("Pause"));
  await choose(1);
  await press("Play");
  assert.equal(video(1).paused, false);
});

test("they fade when nothing moves and come back with the mouse over the tile or a key", async () => {
  await open(2, "2");
  await choose(1);
  assert.equal(hidden(), false);
  await wait(3200);
  assert.equal(hidden(), true);
  const move = (el: Element, x: number) =>
    act(() =>
      el.dispatchEvent(
        new window.MouseEvent("pointermove", { bubbles: true, screenX: x, screenY: 5 }),
      ),
    );
  await move(video(0), 4);
  assert.equal(hidden(), true, "a mouse over another picture is no reason");
  await move(video(1), 9);
  assert.equal(hidden(), false);
  await wait(3200);
  await key("a");
  assert.equal(hidden(), false);
});

test("sound: mute, unmute and one volume for all tiles, kept for the next time", async () => {
  await open(2, "2");
  await choose(1);
  assert.equal(video(1).volume, 1, "as before this version");
  await press("Mute");
  assert.deepEqual(sounds(), [false, false]);
  assert.deepEqual(bars(), [false, true], "the controls stay to switch it on again");
  await press("Unmute");
  assert.deepEqual(sounds(), [false, true]);
  await key("ArrowDown");
  await key("ArrowDown");
  assert.equal(Math.round(video(1).volume * 100), 90);
  await choose(0);
  assert.equal(Math.round(video(0).volume * 100), 90);
  assert.equal(Number(localStorage.getItem("harbor.multiview.volume")), 0.9);
  await key("m");
  assert.deepEqual(sounds(), [false, false]);
  await key("ArrowUp");
  assert.deepEqual(sounds(), [true, false], "turning it up is wanting to hear it");
});

test("a broken saved volume is full volume", async () => {
  await open(1, "1", {}, "nonsense");
  await choose(0);
  assert.equal(video(0).volume, 1);
});

test("the keys of the player work for the chosen tile, and only once one is chosen", async () => {
  await open(2, "2");
  await key(" ", { code: "Space" });
  assert.equal(video(0).paused, false);
  await choose(1);
  await key(" ", { code: "Space" });
  assert.equal(video(1).paused, true);
  await key(" ", { code: "Space" });
  assert.equal(video(1).paused, false);
  await key("f", { code: "KeyF" });
  await wait(20);
  assert.equal(full(), 1);
  await key("f", { code: "KeyF" });
  await wait(20);
  assert.equal(full(), -1);
  await press("Change channel", tiles()[1]);
  await key(" ", { code: "Space" });
  assert.equal(video(1).paused, false, "not under the channel window");
});

test("full screen has the same controls and only two states", async () => {
  await open(4);
  await choose(1);
  await press(full() < 0 ? "Enter fullscreen" : "Exit fullscreen", tiles()[Math.max(full(), 1)]);
  assert.equal(full(), 1);
  assert.equal(screen.getWindowFullscreen(), true);
  assert.deepEqual(bars(), [false, true, false, false]);
  await press(full() < 0 ? "Enter fullscreen" : "Exit fullscreen", tiles()[Math.max(full(), 1)]);
  assert.equal(full(), -1);
  assert.equal(screen.getWindowFullscreen(), false);
});

test("a double click on the controls is no double click on the picture", async () => {
  await open(2, "2");
  await choose(0);
  await act(() =>
    bar().dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true, detail: 2 })),
  );
  await wait(20);
  assert.equal(full(), -1);
});

test("a stream with one version and one sound offers no settings", async () => {
  await open(1, "1");
  await choose(0);
  assert.equal(button("Settings"), null);
});

test("quality, sound track and subtitles of the stream, for that tile only", async () => {
  g.stream = {
    levels: LEVELS,
    audioTracks: [
      { name: "English", lang: "en" },
      { name: "French", lang: "fr" },
    ],
  };
  await open(2, "2");
  const text = Object.assign(new window.EventTarget(), {
    kind: "subtitles",
    label: "English CC",
    language: "en",
    mode: "disabled",
    activeCues: null,
  });
  Object.defineProperty(video(1), "textTracks", {
    value: Object.assign(new window.EventTarget(), { 0: text, length: 1 }),
  });
  await choose(1);
  await press("Settings");
  await click(row("Quality"));
  await click(row("720p"));
  const at = (n: number) => g.players.findLast((one: any) => !one.dead && one.url === address(n));
  assert.equal(at(1).nextLevel, 1);
  assert.equal(at(0).nextLevel, -1);
  await click(row("Quality"));
  await click(row("Audio track"));
  await click(row("French"));
  assert.equal(at(1).audioTrack, 1);
  assert.equal(at(0).audioTrack, 0);
  await click(row("Audio track"));
  await click(row("Subtitles"));
  await click(row("English CC"));
  assert.equal(text.mode, "showing");
  await click(row("Off"));
  assert.equal(text.mode, "disabled");
  await wait(3200);
  assert.equal(hidden(), false, "an open menu keeps the controls");
  await key("Escape");
  await wait(150);
  assert.equal(document.querySelector('[role="menu"]'), null);
});

test("Escape closes the menu first, then full screen", async () => {
  g.stream = { levels: LEVELS };
  await open(2, "2");
  await choose(0);
  await press(full() < 0 ? "Enter fullscreen" : "Exit fullscreen", tiles()[Math.max(full(), 0)]);
  await press("Settings");
  await key("Escape");
  await wait(150);
  assert.equal(document.querySelector('[role="menu"]'), null);
  assert.equal(full(), 0);
  await key("Escape");
  await wait(20);
  assert.equal(full(), -1);
});

test("rewind and back to live only where the stream keeps something", async () => {
  await open(2, "2");
  await choose(0);
  assert.equal(bar().querySelector("[data-player-seekbar]"), null);
  g.stream = {
    latestLevelDetails: { live: true, fragmentStart: 100, edge: 300 },
    liveSyncPosition: 280,
  };
  await page!.unmount();
  await open(2, "2");
  await choose(0);
  video(0).currentTime = 200;
  await act(() => video(0).dispatchEvent(new window.Event("timeupdate")));
  await wait(150);
  assert.ok(bar().querySelector("[data-player-seekbar]"));
  const back = [...bar().querySelectorAll("button")].find((one) =>
    one.textContent!.includes("Go to live"),
  );
  await click(back);
  assert.equal(video(0).currentTime, 280);
});

test("Subling is on one tile at a time and follows the sound", async () => {
  await open(4);
  await choose(1);
  assert.deepEqual(sublings(), []);
  await press("Turn Subling on");
  assert.deepEqual(sublings(), [address(1)]);
  assert.equal(document.querySelector("[data-subling]")!.getAttribute("data-others"), "3");
  await choose(2);
  assert.deepEqual(sublings(), [address(2)]);
  const [first, off, second] = g.sublings as string[];
  assert.equal(g.sublings.length, 3);
  assert.equal(off, first.replace("on ", "off "), "the first ended before the second began");
  assert.notEqual(second, first);
  assert.ok(!g.sublings.join().includes("fixture"), "an address can hold a password");
  await press("Mute");
  assert.deepEqual(sublings(), [address(2)], "reading without sound is fine");
  await press("Turn Subling off");
  assert.deepEqual(sublings(), []);
});

test("Subling ends with its tile, its layout and the page", async () => {
  await open(4);
  await choose(3);
  await press("Turn Subling on");
  await press("Close cell", tiles()[3]);
  assert.deepEqual(sublings(), []);
  await choose(2);
  assert.ok(button("Turn Subling on"), "it does not jump to another tile by itself");
  await press("Turn Subling on");
  await click(document.querySelector('[title="Side by side"]'));
  await wait(20);
  assert.deepEqual(sublings(), []);
  await act(() => tiles().forEach((_, at) => video(at).play()));
  await choose(0);
  await press("Turn Subling on");
  await act(() => setActive(false));
  await wait(20);
  await act(() => setActive(true));
  await wait(20);
  assert.deepEqual(sublings(), []);
});

test("Subling's shortcut works here, for the tile with the sound", async () => {
  await open(2, "2");
  await key("U", { shiftKey: true, code: "KeyU" });
  assert.deepEqual(sublings(), [address(0)]);
  await key("U", { shiftKey: true, code: "KeyU" });
  assert.deepEqual(sublings(), []);
});

test("no Subling button where it can't hear a channel or was never wanted", async () => {
  system = "linux";
  const { osClass } = await import("../src/lib/platform");
  void osClass;
  await open(1, "1", { sublingAway: "off" });
  await choose(0);
  assert.equal(button("Turn Subling on"), null);
});

test("another video that is open keeps its own clock and its Subling", async () => {
  await open(2, "2");
  await choose(0);
  await press("Turn Subling on");
  clock.setPlaybackClock(1234, 5);
  await act(() => clock.setPlaybackStatus("playing"));
  await wait(20);
  assert.deepEqual(sublings(), []);
  clock.setPlaybackClock(1234, 5);
  video(0).currentTime = 50;
  await act(() => video(0).dispatchEvent(new window.Event("timeupdate")));
  assert.equal(clock.getPlaybackPosition(), 1234);
  assert.equal(button("Turn Subling on"), null);
});

test("an empty tile and a dead stream have no controls that do nothing", async () => {
  await open(1);
  await choose(0);
  await press("Close cell", tiles()[0]);
  assert.equal(document.querySelector("[data-tile-controls]"), null);
});

test("one full screen button: the one the tile always had", async () => {
  await open(2, "2");
  await choose(0);
  assert.equal(tiles()[0].querySelectorAll('[aria-label="Enter fullscreen"]').length, 1);
  assert.equal(button("Fullscreen"), null);
});

test("Subling that was turned on in full screen doesn't go over to another picture", async () => {
  await open(2, "2");
  await act(() => tiles().forEach((_, at) => video(at).play()));
  await choose(0);
  await press("Enter fullscreen", tiles()[1]);
  await press("Turn Subling on");
  assert.deepEqual(sublings(), [address(1)]);
  await press("Exit fullscreen", tiles()[1]);
  assert.deepEqual(sounds(), [true, false]);
  assert.deepEqual(sublings(), []);
  await press("Turn Subling on");
  await press("Enter fullscreen", tiles()[1]);
  assert.deepEqual(sublings(), [address(1)]);
  await press("Exit fullscreen", tiles()[1]);
  assert.deepEqual(sublings(), [address(0)], "back where it was");
});

test("a paused picture stays when its stream breaks, and play connects again", async () => {
  const { createTileBridge } = await import("../src/lib/multiview/tile-bridge");
  let connected = 0;
  const bridge = createTileBridge({ url: address(0) }, () => connected++);
  const one = document.createElement("video") as any;
  bridge.media({ video: one, hls: () => null });
  await one.play();
  assert.equal(bridge.broke(), false, "a running one connects again by itself");
  one.pause();
  assert.equal(bridge.broke(), true);
  await bridge.play();
  assert.equal(connected, 1);
  bridge.media({ video: one, hls: () => null });
  await bridge.play();
  assert.equal(connected, 1);
  bridge.media(null);
});

test("a raw channel that was paused for long is opened again", async (t) => {
  const { createTileBridge } = await import("../src/lib/multiview/tile-bridge");
  t.mock.timers.enable({ apis: ["Date"] });
  let connected = 0;
  const bridge = createTileBridge({ url: "https://fixture.invalid/1.ts" }, () => connected++);
  const one = document.createElement("video") as any;
  Object.defineProperty(one, "buffered", { value: { length: 1, start: () => 0, end: () => 60 } });
  bridge.media({ video: one, hls: () => null });
  for (const [pause, times] of [[10_000, 0], [31_000, 1]]) {
    await one.play();
    one.pause();
    t.mock.timers.tick(pause);
    await bridge.play();
    assert.equal(connected, times);
  }
  bridge.media(null);
});

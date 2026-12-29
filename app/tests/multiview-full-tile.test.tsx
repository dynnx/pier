import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { afterEach, beforeEach } from "node:test";
import { act, renderElement } from "./helpers/picker-dom";

/** Players that load nothing. Only which video is on the page, and its sound, matter here. */
const STANDINS: Record<string, string> = {
  "hls.js": `export default class Hls { static isSupported = () => true; static Events = {}; static ErrorDetails = {}; static ErrorTypes = {}; on(){} loadSource(){} attachMedia(){} startLoad(){} destroy(){} }`,
  "mpegts.js": `export default { isSupported: () => false, Events: {} };`,
};
registerHooks({
  resolve: (name, context, next) =>
    STANDINS[name]
      ? {
          url: `data:text/javascript,${encodeURIComponent(STANDINS[name])}`,
          format: "module",
          shortCircuit: true,
        }
      : next(name, context),
});
Object.assign(window.HTMLMediaElement.prototype, { play: async () => {}, pause() {}, load() {} });

const { useState } = await import("react");
const { MultiviewView } = await import("../src/views/multiview");
const { ListToastHost } = await import("../src/components/lists/list-toast");
const { queueForMultiview } = await import("../src/lib/multiview/store");
const screen = await import("../src/lib/fullscreen-state");
const { consumeBack, hasBackHandlers } = await import("../src/lib/back-intercept");
const { useKeyboardNavigation } = await import("../src/lib/keyboard-navigation");

const { FavoritesProvider } = await import("../src/lib/iptv/favorites");

// A page of its own is always the one with the keyboard.
Object.assign(globalThis, {
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  HTMLInputElement: window.HTMLInputElement,
  HTMLSelectElement: window.HTMLSelectElement,
});
document.hasFocus = () => true;

const wait = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));
const settle = () => wait(20);
const tiles = () => [...document.querySelectorAll<HTMLElement>("[data-multiview-tile]")];
const videos = () => [...document.querySelectorAll("video")];
const full = () => tiles().findIndex((one) => one.hasAttribute("data-full"));
const sound = () => videos().map((one) => !one.muted);
const press = (at: number, label: string) =>
  act(() => tiles()[at].querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
const enter = async (at: number) => {
  await press(at, "Enter fullscreen");
  await settle();
};
/** What a browser sends for a real double click. */
const twice = async (el: Element) => {
  for (const [type, detail] of [
    ["click", 1],
    ["click", 2],
    ["dblclick", 2],
  ] as const)
    await act(() => el.dispatchEvent(new window.MouseEvent(type, { bubbles: true, detail })));
  await settle();
};
const key = (name: string, more: KeyboardEventInit = {}) =>
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(
      new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more }),
    );
  });
const escape = async () => {
  await key("Escape");
  await settle();
};
const picker = () => document.querySelector("[data-channel-picker]");

let page: { unmount: () => Promise<void> } | null = null;
let setActive: (on: boolean) => void;
let leftThePage = 0;

function Shell({ tv }: { tv: boolean }) {
  useKeyboardNavigation({
    enabled: tv,
    onBack: () => {
      if (!consumeBack()) leftThePage++;
      return true;
    },
  });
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
      <ListToastHost />
    </FavoritesProvider>
  );
}

async function open(count: number, layout = "2x2", tv = false) {
  page = await renderElement(<div />);
  await page.unmount();
  for (let at = 0; at < count; at++)
    queueForMultiview({ name: `Channel ${at}`, url: `https://fixture.invalid/${at}.m3u8` });
  const clear = localStorage.clear;
  // renderElement empties the storage before it draws, and the layout is read from it.
  Object.getPrototypeOf(localStorage).clear = function () {
    clear.call(this);
    this.setItem("harbor.multiview.layout", layout);
  };
  page = await renderElement(<Shell tv={tv} />);
  Object.getPrototypeOf(localStorage).clear = clear;
  await settle();
}

beforeEach(() => {
  leftThePage = 0;
});
afterEach(async () => {
  await page?.unmount();
  page = null;
  await settle();
  screen.setWindowFullscreen(false);
});

test("the button fills the screen with that video and goes back to the same grid", async () => {
  await open(4);
  const before = videos();
  const shape = () => tiles().map((one) => one.parentElement!.outerHTML.split(">")[0]);
  const places = shape();
  await press(1, "Unmute this cell");
  assert.deepEqual(sound(), [false, true, false, false]);
  await enter(3);
  assert.equal(full(), 3);
  assert.equal(screen.getWindowFullscreen(), true);
  assert.deepEqual(sound(), [false, false, false, true], "its sound comes on, the others go quiet");
  assert.ok(
    videos().every((one, at) => one === before[at]),
    "no video starts again",
  );
  assert.deepEqual(
    tiles().map((one) => one.hasAttribute("inert")),
    [true, true, true, false],
    "keys and a controller cannot reach the covered tiles",
  );
  await press(3, "Exit fullscreen");
  await settle();
  assert.equal(full(), -1);
  assert.equal(screen.getWindowFullscreen(), false);
  assert.deepEqual(sound(), [false, true, false, false], "the sound is where it was");
  assert.ok(
    videos().every((one, at) => one === before[at]),
    "nor on the way back",
  );
  assert.deepEqual(shape(), places);
  assert.ok(tiles().every((one) => !one.hasAttribute("inert")));
});

test("a double click does the same, and its first click does not move the sound for good", async () => {
  await open(4);
  await twice(videos()[2]);
  assert.equal(full(), 2);
  assert.deepEqual(sound(), [false, false, true, false]);
  await twice(videos()[2]);
  assert.equal(full(), -1);
  assert.deepEqual(sound(), [true, false, false, false]);
});

test("a grid without sound is without sound again", async () => {
  await open(2, "2");
  await press(0, "Mute");
  assert.deepEqual(sound(), [false, false]);
  await twice(videos()[0]);
  assert.deepEqual(sound(), [true, false]);
  await escape();
  assert.deepEqual(sound(), [false, false]);
});

test("a double click on a button of the tile is no double click on the video", async () => {
  await open(2, "2");
  await twice(tiles()[1].querySelector('[aria-label="Unmute this cell"]')!);
  assert.equal(full(), -1);
});

for (const tv of [false, true]) {
  const keys = `controller keys ${tv ? "on" : "off"}`;

  test(`Escape goes back one step at a time, ${keys}`, async () => {
    await open(4, "2x2", tv);
    await act(() => screen.enterWindowFullscreen());
    await enter(0);
    await press(0, "Change channel");
    await settle();
    assert.ok(picker());
    await escape();
    assert.equal(picker(), null, "the channel window first");
    assert.equal(full(), 0);
    await escape();
    assert.equal(full(), -1, "then the video");
    assert.equal(screen.getWindowFullscreen(), true, "the whole grid was full screen before");
    await escape();
    assert.equal(screen.getWindowFullscreen(), false, "then the window");
    assert.equal(leftThePage, 0);
    assert.equal(hasBackHandlers(), false);
  });

  test(`the channel window over a full screen grid closes alone, ${keys}`, async () => {
    await open(2, "2", tv);
    await act(() => screen.enterWindowFullscreen());
    await press(1, "Change channel");
    await escape();
    assert.equal(picker(), null);
    assert.equal(screen.getWindowFullscreen(), true);
    assert.equal(leftThePage, 0);
  });

  test(`full screen switched on over an open channel window, ${keys}`, async () => {
    await open(2, "2", tv);
    await press(1, "Change channel");
    await act(() => screen.toggleWindowFullscreen());
    await escape();
    assert.equal(picker(), null);
    assert.equal(screen.getWindowFullscreen(), true);
  });
}

test("a held Escape is one step", async () => {
  await open(2, "2");
  await act(() => screen.enterWindowFullscreen());
  await enter(0);
  await key("Escape");
  for (let n = 0; n < 5; n++) await key("Escape", { repeat: true });
  await settle();
  assert.equal(full(), -1);
  assert.equal(screen.getWindowFullscreen(), true);
});

test("the mouse's back button leaves the video, not the page", async () => {
  await open(2, "2");
  let heard = 0;
  const live = () => heard++;
  window.addEventListener("harbor:local-back", live);
  await enter(1);
  const back = new window.Event("harbor:local-back", { cancelable: true });
  await act(() => window.dispatchEvent(back));
  await settle();
  assert.equal(back.defaultPrevented, true);
  assert.equal(heard, 0);
  assert.equal(full(), -1);
  await act(() =>
    window.dispatchEvent(new window.Event("harbor:local-back", { cancelable: true })),
  );
  assert.equal(heard, 1, "from the plain grid the page hears it as before");
  window.removeEventListener("harbor:local-back", live);
});

test("closing the channel goes back to the grid with the sound it had", async () => {
  await open(4);
  await enter(2);
  await press(2, "Close cell");
  await settle();
  assert.equal(full(), -1);
  assert.equal(screen.getWindowFullscreen(), false);
  assert.equal(videos().length, 3);
  assert.deepEqual(sound(), [true, false, false]);
});

test("closing the channel that also had the sound gives it to another one", async () => {
  await open(3);
  await enter(0);
  await press(0, "Close cell");
  await settle();
  assert.equal(full(), -1);
  assert.deepEqual(sound(), [true, false]);
});

test("full screen switched off by F11 or the system brings the grid back", async () => {
  await open(4);
  await enter(1);
  await act(() => screen.toggleWindowFullscreen());
  await settle();
  assert.equal(full(), -1);
  assert.equal(screen.getWindowFullscreen(), false);
  assert.deepEqual(sound(), [true, false, false, false]);
});

test("the browser's own way out of full screen is noticed", async () => {
  await open(2, "2");
  await enter(1);
  await act(() => document.dispatchEvent(new window.Event("fullscreenchange")));
  await settle();
  assert.equal(full(), -1);
});

test("leaving Multiview from a full screen video leaves nothing behind", async () => {
  await open(2, "2");
  await enter(1);
  await act(() => setActive(false));
  await settle();
  assert.equal(screen.getWindowFullscreen(), false);
  assert.equal(videos().length, 0);
  await act(() => setActive(true));
  await settle();
  assert.equal(full(), -1);
  assert.equal(hasBackHandlers(), false);
});

test("in and out quickly ends as asked last", async () => {
  await open(4);
  await press(0, "Enter fullscreen");
  await press(0, "Exit fullscreen");
  await press(2, "Enter fullscreen");
  await settle();
  assert.equal(full(), 2);
  assert.equal(screen.getWindowFullscreen(), true);
  await press(2, "Exit fullscreen");
  await settle();
  assert.equal(full(), -1);
  assert.equal(screen.getWindowFullscreen(), false);
  assert.deepEqual(sound(), [true, false, false, false]);
});

test("the ninth tile works, and an empty tile offers nothing", async () => {
  await open(9, "3x3");
  await enter(8);
  assert.equal(full(), 8);
  await page!.unmount();
  await settle();
  assert.equal(screen.getWindowFullscreen(), false);
  await open(1);
  assert.equal(document.querySelectorAll('[aria-label="Enter fullscreen"]').length, 2);
  assert.equal(tiles().length, 1, "one for the video and one for the whole grid");
});

test("the buttons go when nothing moves and come back with the mouse or a key", async () => {
  await open(2, "2");
  await enter(1);
  const bar = () => tiles()[1].querySelector("[data-tile-bar]")!;
  await wait(3200);
  assert.ok(!bar().hasAttribute("data-away"), "they stay while nothing plays yet");
  await act(() => videos()[1].dispatchEvent(new window.Event("playing")));
  assert.ok(bar().hasAttribute("data-away"));
  await act(() =>
    window.dispatchEvent(new window.MouseEvent("pointermove", { screenX: 5, screenY: 5 })),
  );
  assert.ok(!bar().hasAttribute("data-away"));
  await wait(3200);
  assert.ok(bar().hasAttribute("data-away"));
  await act(() =>
    window.dispatchEvent(new window.MouseEvent("pointermove", { screenX: 5, screenY: 5 })),
  );
  assert.ok(bar().hasAttribute("data-away"), "a mouse that did not move wakes nothing");
  await key("a");
  assert.ok(!bar().hasAttribute("data-away"));
});

test("a full screen grid shows its own controls again when the mouse moves", async () => {
  await open(2, "2");
  await act(() => screen.enterWindowFullscreen());
  await settle();
  const row = () => document.querySelector("[data-multiview-controls]")!;
  assert.ok(row().querySelector('[title="Quad"]'), "the layouts are there");
  assert.ok(!row().hasAttribute("data-away"));
  await wait(3200);
  assert.ok(row().hasAttribute("data-away"));
  await act(() =>
    window.dispatchEvent(new window.MouseEvent("pointermove", { screenX: 9, screenY: 5 })),
  );
  assert.ok(!row().hasAttribute("data-away"));
});

test("Subling's shortcut says why nothing happens, once and only when pressed", async () => {
  await open(2, "2");
  const line = "Subling works when you watch a single channel.";
  assert.ok(!document.body.textContent!.includes(line));
  await key("U", { shiftKey: true, code: "KeyU" });
  assert.ok(document.body.textContent!.includes(line));
});

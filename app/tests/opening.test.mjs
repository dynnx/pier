import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { runInNewContext } from "node:vm";
import "./_localstorage-stub.ts";
import { keepOpeningHere, openingStyle, readOpening } from "@/lib/opening";
import { isPortable } from "@/lib/backup";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map((m) => m[1])
  .find((s) => s.includes("pier:opening-skip"));

/** Runs the start page's own script the way a window would. */
function start({
  hour = 21,
  search = "",
  path = "/",
  label,
  saved = "pier",
  ownLogo = false,
  onboarding = '{"onboarded":true}',
  picture = "loads",
  loaded = true,
  here = null,
  earlierHere = null,
  shown = false,
} = {}) {
  const on = new Set();
  const listeners = {};
  const sent = [];
  const timers = [];
  const pictures = [];
  const boot = {
    dataset: {},
    isConnected: true,
    classList: { contains: (c) => on.has(c), add: (c) => on.add(c) },
  };
  const context = {
    URLSearchParams,
    JSON,
    Date: class {
      getHours() {
        return hour;
      }
    },
    location: { search, pathname: path },
    document: {
      readyState: loaded ? "complete" : "loading",
      getElementById: (id) =>
        id === "harbor-boot" ? boot : id === "harbor-custom-boot-art" && ownLogo ? {} : null,
    },
    localStorage: {
      getItem: (k) =>
        k === "harbor.onboarding"
          ? onboarding
          : k === "harbor.opening.v1"
            ? saved
            : k === "harbor.startup.opening.v2"
              ? here
              : k === "harbor.startup.opening"
                ? earlierHere
                : null,
    },
    sessionStorage: { getItem: () => (shown ? "1" : null), setItem() {} },
    getComputedStyle: () => ({ getPropertyValue: () => 'url("/night.webp")' }),
    setTimeout: (run) => timers.push(run),
    clearTimeout: (n) => (timers[n - 1] = null),
    addEventListener: (type, run) => (listeners[type] ??= []).push(run),
    dispatchEvent: (event) => sent.push(event.type),
    Event: class {
      constructor(type) {
        this.type = type;
      }
    },
    Image: class {
      set src(value) {
        pictures.push(value);
        if (picture === "loads") this.onload();
        if (picture === "missing") this.onerror();
      }
    },
  };
  context.window = context;
  if (label) context.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label } } };
  runInNewContext(script, context);
  return {
    scene: boot.dataset.scene,
    boot,
    on,
    sent,
    pictures,
    listeners,
    context,
    late: () => timers.forEach((run) => run?.()),
    load: () => listeners.load?.forEach((run) => run()),
    press(type, key, extra = {}) {
      const event = {
        type,
        key,
        code: key,
        stopped: false,
        preventDefault() {},
        stopImmediatePropagation() {
          this.stopped = true;
        },
        ...extra,
      };
      listeners[type]?.forEach((run) => run(event));
      return event;
    },
  };
}

test("the pier follows the time of day", () => {
  const at = (hour) => start({ hour }).scene;
  assert.deepEqual([0, 5, 6, 7, 16, 17, 19, 20, 23].map(at), [
    "night",
    "night",
    "dusk",
    "day",
    "day",
    "dusk",
    "dusk",
    "night",
    "night",
  ]);
});

test("the start page and the settings read the choice the same way", () => {
  for (const saved of [null, "pier", "mark", "broken"])
    for (const ownLogo of [false, true])
      assert.equal(
        start({ saved, ownLogo }).scene ? "pier" : "mark",
        openingStyle(saved),
        `${saved} ${ownLogo}`,
      );
});

test("without a choice Pier starts with only the logo", () => {
  assert.equal(openingStyle(null), "mark");
  assert.equal(openingStyle("broken"), "mark");
  localStorage.clear();
  assert.equal(readOpening(), "mark");
  for (const label of [undefined, "main"]) {
    const run = start({ saved: null, label });
    assert.equal(run.scene, undefined);
    assert.deepEqual(run.pictures, [], "no picture is loaded for nothing");
    assert.deepEqual(run.listeners, {}, "keys and clicks are left alone");
  }
});

test("a choice made before stays", () => {
  assert.equal(openingStyle("pier"), "pier");
  assert.equal(start({ saved: "pier", ownLogo: true }).scene, "night");
  assert.equal(start({ saved: "mark" }).scene, undefined);
});

test("other windows, the phone remote and the first setup keep the plain start", () => {
  for (const search of [
    "?pip=1",
    "?harbor-modal=1",
    "?harbor-overlay=1",
    "?harbor-dj=1",
    "?harbor-captions=1",
    "?harbor-video-pip=1",
    "?remote=1",
  ])
    assert.equal(start({ search }).scene, undefined, search);
  assert.equal(start({ path: "/remote" }).scene, undefined);
  assert.equal(start({ path: "/reader/" }).scene, undefined);
  assert.equal(start({ label: "harbor-pip" }).scene, undefined);
  assert.equal(start({ label: "main" }).scene, "night");
  assert.equal(start({ onboarding: null }).scene, undefined);
  assert.equal(start({ onboarding: '{"onboarded":false}' }).scene, undefined);
  assert.equal(start({ onboarding: "{broken" }).scene, undefined);
});

test("a picture that is missing or late gives the plain mark, never an empty screen", () => {
  assert.equal(start({ picture: "missing" }).scene, undefined);
  const slow = start({ picture: "waits" });
  slow.late();
  assert.equal(slow.boot.dataset.scene, undefined);
  const good = start();
  good.late();
  assert.equal(good.boot.dataset.scene, "night");
});

test("in the app the lamps wait until the window is shown", () => {
  const run = start({ label: "main", loaded: false });
  assert.equal(run.on.has("on"), false);
  run.load();
  assert.equal(run.on.has("on"), true);
});

test("any key skips and does nothing else; shortcuts stay shortcuts", () => {
  const run = start();
  assert.equal(run.press("keydown", "q", { metaKey: true }).stopped, false);
  assert.equal(run.press("keydown", "Shift").stopped, false);
  assert.deepEqual(run.sent, []);
  assert.equal(run.press("keydown", "Enter").stopped, true);
  assert.deepEqual(run.sent, ["pier:opening-skip"]);
  assert.equal(run.context.__pierOpeningSkipped, true);
  run.on.add("gone");
  // Held down over the end of the opening, and let go after it.
  assert.equal(run.press("keydown", "Enter", { repeat: true }).stopped, true);
  assert.equal(run.press("keyup", "Enter").stopped, true);
  assert.equal(run.press("keydown", "Enter").stopped, false);
  assert.equal(run.press("keyup", "Enter").stopped, false);
});

test("a click skips too", () => {
  const run = start();
  run.press("pointerdown", "");
  assert.deepEqual(run.sent, ["pier:opening-skip"]);
});

test("a tap does not go on to what is under it in Home", () => {
  const run = start();
  assert.equal(run.press("pointerdown", "").stopped, true);
  run.on.add("gone");
  for (const type of ["touchstart", "pointerup", "touchend", "mousedown", "mouseup", "click"])
    assert.equal(run.press(type, "").stopped, true, type);
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click"])
    assert.equal(run.press(type, "").stopped, false, type);
});

test("every other key skips too, and one let go outside the window is not remembered", () => {
  for (const key of ["Delete", "Home", "PageDown", " "])
    assert.equal(start().press("keydown", key).stopped, true, key);
  const f = start();
  assert.equal(f.press("keydown", "F11").stopped, false);
  assert.deepEqual(f.sent, ["pier:opening-skip"]);
  const run = start();
  run.press("keydown", "Enter");
  run.on.add("gone");
  assert.equal(run.press("keydown", "Enter").stopped, false);
  assert.equal(run.press("keydown", "Enter", { repeat: true }).stopped, false);
  assert.equal(run.press("keyup", "Enter").stopped, false);
});

test("a reload in the app does not wait: its window is there already", () => {
  assert.equal(start({ label: "main", loaded: false, shown: true }).on.has("on"), true);
});

test("the server version goes by what this browser kept", () => {
  const here = (more) => start({ saved: null, onboarding: null, ...more });
  assert.equal(here({ here: "pier" }).scene, "night");
  assert.equal(here({ here: "mark" }).scene, undefined);
  assert.equal(here({ here: "" }).scene, undefined);
  // What was kept while the pier was the default is no choice.
  assert.equal(here({ earlierHere: "pier" }).scene, undefined);
  localStorage.clear();
  localStorage.setItem("harbor.startup.opening", "pier");
  localStorage.setItem("harbor.onboarding", '{"onboarded":true}');
  keepOpeningHere();
  assert.equal(localStorage.getItem("harbor.startup.opening.v2"), "mark");
  assert.equal(localStorage.getItem("harbor.startup.opening"), null);
  localStorage.setItem("harbor.opening.v1", "pier");
  keepOpeningHere();
  assert.equal(localStorage.getItem("harbor.startup.opening.v2"), "pier");
  localStorage.setItem("harbor.opening.v1", "mark");
  keepOpeningHere();
  assert.equal(localStorage.getItem("harbor.startup.opening.v2"), "mark");
  localStorage.setItem("harbor.onboarding", "{}");
  keepOpeningHere();
  assert.equal(localStorage.getItem("harbor.startup.opening.v2"), "");
});

test("the choice goes along in a backup", () => {
  assert.equal(isPortable("harbor.opening.v1"), true);
});

test("the waves of the old loading picture run under the logo, and only there", () => {
  const { document } = new JSDOM(html).window;
  const boot = document.getElementById("harbor-boot");
  const waves = document.getElementById("pier-waves");
  assert.equal(waves.parentElement, boot);
  // The logo stays the first picture of the start screen: their own launch logo takes its place.
  assert.ok(boot.querySelector(":scope > svg").compareDocumentPosition(waves) & 4);
  assert.equal(waves.querySelectorAll(":scope > b").length, 3);
  assert.equal(waves.getAttribute("aria-hidden"), "true");
  const css = html.replace(/\s+/g, " ");
  assert.match(
    css,
    /#harbor-boot\[data-scene\] #pier-waves, #harbor-custom-boot-art ~ #pier-waves \{ display: none; \}/,
  );
  // A start is the busiest moment of the app: nothing here may wait for the page to be drawn anew.
  const frames = [...css.matchAll(/@keyframes pierWave\w+ \{(.*?\}) \}/g)].map((m) => m[1]);
  assert.equal(frames.length, 6);
  for (const f of frames)
    assert.deepEqual([...new Set(f.match(/[a-z-]+(?=:)/g))].sort(), [
      "animation-timing-function",
      "transform",
    ]);
  // The app's own rule ends every animation at once when the computer asks for less motion. Ended,
  // all three waves lie there whole, one through the other: they are the sign that Pier is loading.
  assert.match(
    css,
    /reduce\) \{ #pier-waves i \{ animation-duration: 2\.0333s !important; animation-iteration-count: infinite !important; \}/,
  );
  assert.doesNotMatch(css, /#pier-waves[^{]*\{[^}]*animation-play-state: paused/);
});

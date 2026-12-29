// Play makes the window full screen; however it ends, the window is as it was before Play.
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
let refuse = false;
let shown: unknown = null;
const doc = dom.window.document;
Object.defineProperty(doc, "fullscreenElement", { get: () => shown });
const change = () => doc.dispatchEvent(new dom.window.Event("fullscreenchange"));
let asked = 0;
const can = async () => {
  asked++;
  if (refuse) throw new TypeError("no press");
  shown = doc.documentElement;
  change();
};
Object.assign(doc.documentElement, { requestFullscreen: can });
Object.assign(doc, {
  exitFullscreen: async () => {
    shown = null;
    change();
  },
});
for (const key of ["window", "document", "localStorage", "Event", "CustomEvent"] as const)
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : dom.window[key as never] });

const screen = await import("../src/lib/fullscreen-state.ts");
const { borrowWindowFullscreen, fullscreenIsLent } = await import("../src/lib/window-fullscreen-loan.ts");
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const long = () => wait(450);
const keep = (keepFullscreenOnExit: boolean) =>
  dom.window.localStorage.setItem("harbor.settings", JSON.stringify({ keepFullscreenOnExit }));
const film = { film: true };
const clean = async () => {
  await screen.exitWindowFullscreen();
  if (screen.getWindowFullscreen()) await screen.exitWindowFullscreen();
  refuse = false;
  keep(true);
};

test("a window is full screen while something plays and a window again after", async () => {
  await clean();
  const back = borrowWindowFullscreen(film);
  await wait();
  assert.equal(screen.getWindowFullscreen(), true);
  assert.equal(fullscreenIsLent(), true);
  back();
  await long();
  assert.equal(screen.getWindowFullscreen(), false);
  assert.equal(shown, null);
});

test("Pier that was full screen before stays full screen", async () => {
  await clean();
  await screen.enterWindowFullscreen();
  const back = borrowWindowFullscreen(film);
  await wait();
  assert.equal(fullscreenIsLent(), true, "one press leaves the film, not full screen first");
  back();
  await long();
  assert.equal(screen.getWindowFullscreen(), true);
});

test("from the loading picture to the video and to the next episode it never leaves full screen", async () => {
  await clean();
  const search = borrowWindowFullscreen(film);
  await wait();
  let left = 0;
  const stop = screen.subscribeFullscreen(() => !screen.getWindowFullscreen() && left++);
  // The player takes over a moment after the loading picture is gone, and again for the next one.
  search();
  await wait(100);
  const player = borrowWindowFullscreen(film);
  await screen.exitWindowFullscreenOnPlayerClose();
  player();
  await wait(100);
  const next = borrowWindowFullscreen(film);
  await long();
  assert.equal(left, 0);
  assert.equal(screen.getWindowFullscreen(), true);
  stop();
  next();
  await long();
  assert.equal(screen.getWindowFullscreen(), false);
});

test("made a window by hand it stays one, also for the next episode", async () => {
  await clean();
  const one = borrowWindowFullscreen(film);
  await wait();
  await screen.toggleWindowFullscreen();
  assert.equal(screen.getWindowFullscreen(), false);
  const two = borrowWindowFullscreen(film);
  one();
  await long();
  assert.equal(screen.getWindowFullscreen(), false);
  two();
  await long();
  assert.equal(screen.getWindowFullscreen(), false);
});

test("a browser that refuses fills the window, and the button asks again", async () => {
  await clean();
  refuse = true;
  const back = borrowWindowFullscreen(film);
  await wait();
  assert.equal(screen.getWindowFullscreen(), false, "the button must not say it is full screen");
  refuse = false;
  asked = 0;
  await screen.toggleWindowFullscreen();
  assert.equal(asked, 1);
  assert.equal(screen.getWindowFullscreen(), true);
  back();
  await long();
  assert.equal(screen.getWindowFullscreen(), false);
});

test("who leaves full screen with the player still does, also when Pier was full before", async () => {
  await clean();
  keep(false);
  await screen.enterWindowFullscreen();
  const back = borrowWindowFullscreen(film);
  await wait();
  back();
  await long();
  assert.equal(screen.getWindowFullscreen(), false);
});

test("cancelled right away, while the next one is only being asked for", async () => {
  await clean();
  screen.beginMarathonAdvance();
  const back = borrowWindowFullscreen(film);
  await wait();
  back();
  await long();
  assert.equal(screen.getWindowFullscreen(), false);
});

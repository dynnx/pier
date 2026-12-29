// The small window is only the picture, and going back gives the window as it was.
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body><div id=root></div></body></html>", { url: "http://localhost/", pretendToBeVisual: true });
const calls: { cmd: string; args: any }[] = [];
const names = () => calls.map((c) => c.cmd).filter((c) => !c.startsWith("plugin:") && !/hdr|mpv|webview/.test(c));
const heard = new Map<string, number[]>();
let n = 0;
const kept: Record<number, (e: unknown) => void> = {};
let full = false;
let small = false;
let fail = false;
let slow = 0;
const PLACE = { x: 40, y: 60, width: 640, height: 360 };
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const say = (event: string) => heard.get(event)?.forEach((h) => kept[h]?.({ event, id: 1, payload: null }));
Object.assign(dom.window, {
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: (f: (e: unknown) => void) => ((kept[++n] = f), n),
    unregisterCallback: () => {},
    invoke: async (cmd: string, args: any) => {
      calls.push({ cmd, args });
      if (cmd === "plugin:event|listen") heard.set(args.event, [...(heard.get(args.event) ?? []), args.handler]);
      if (cmd === "plugin:window|is_fullscreen") return full;
      if (cmd === "window_fullscreen_enter") full = true;
      if (cmd === "window_fullscreen_exit") full = false;
      if (cmd === "window_pip_enter") {
        assert.equal(full, false, "the window is told to be small while it is full screen");
        await wait(slow);
        if (fail) throw new Error("no");
        small = true;
        say("pip://entered");
      }
      if (cmd === "window_pip_exit") {
        small = false;
        say("pip://exited");
        return PLACE;
      }
      return null;
    },
  },
});
for (const key of ["window", "document", "localStorage", "Event", "CustomEvent", "HTMLElement", "navigator", "requestAnimationFrame", "cancelAnimationFrame"] as const)
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : (dom.window as any)[key] });
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { usePipMode } = await import("../src/views/player/hooks/use-pip-mode.ts");
const { useFilmFullscreen } = await import("../src/lib/window-fullscreen-loan.ts");
const screen = await import("../src/lib/fullscreen-state.ts");

let pip: ReturnType<typeof usePipMode>;
function Player({ shape }: { shape: number }) {
  pip = usePipMode({
    bridgeRef: { current: { requestPiP: () => calls.push({ cmd: "browser", args: null }) } as never },
    setChromeHidden: () => {},
    shape,
  });
  return null;
}
function App({ playing, shape = 0 }: { playing: boolean; shape?: number }) {
  useFilmFullscreen(playing);
  return playing ? createElement(Player, { shape }) : null;
}
let root: ReturnType<typeof createRoot>;
const show = (playing: boolean, shape = 0) =>
  act(async () => {
    root.render(createElement(SettingsProvider, null, createElement(App, { playing, shape })));
    await wait(60);
  });
const start = async (shape = 0) => {
  ended = false;
  root = createRoot(document.getElementById("root")!);
  heard.clear();
  await show(true, shape);
  calls.length = 0;
};
let ended = true;
const end = async () => {
  if (ended) return;
  ended = true;
  await show(false);
  await act(() => wait(700));
  act(() => root.unmount());
  if (screen.getWindowFullscreen()) await screen.exitWindowFullscreen();
  full = false;
  fail = false;
  slow = 0;
  localStorage.removeItem("harbor.pip.place");
};
test.afterEach(end);
const press = () => act(async () => void (await pip.togglePipMode()));

test("from full screen: full screen is left first, and comes back after", async () => {
  await start(4 / 3);
  assert.equal(full, true);
  await press();
  assert.deepEqual(names(), ["window_fullscreen_exit", "window_pip_enter"]);
  const enter = calls.find((c) => c.cmd === "window_pip_enter")!;
  assert.deepEqual(enter.args, { shape: 4 / 3, last: null, wasFull: true });
  assert.equal(pip.pipMode, true);
  await press();
  assert.equal(pip.pipMode, false);
  assert.equal(small, false);
  assert.equal(full, true);
  await end();
  assert.equal(full, false);
});

test("from the window it goes back to the window", async () => {
  await start();
  await act(async () => void (await screen.exitWindowFullscreen()));
  calls.length = 0;
  await press();
  await press();
  assert.deepEqual(names(), ["window_pip_enter", "window_pip_exit"]);
  assert.equal(full, false);
});

test("the small window opens where it was the last time", async () => {
  await start();
  await press();
  await press();
  await press();
  assert.deepEqual(calls.filter((c) => c.cmd === "window_pip_enter").at(-1)?.args.last, PLACE);
});

test("a second press while the window still moves does nothing", async () => {
  await start();
  slow = 80;
  await act(async () => void (await Promise.all([pip.togglePipMode(), pip.togglePipMode(), pip.togglePipMode()])));
  assert.equal(names().filter((c) => c === "window_pip_enter").length, 1);
  assert.equal(pip.pipMode, true);
});

test("the shape follows once the picture is known", async () => {
  await start();
  await press();
  assert.equal(calls.find((c) => c.cmd === "window_pip_enter")?.args.shape, null);
  await show(true, 2.39);
  assert.deepEqual(calls.filter((c) => c.cmd === "window_pip_shape").map((c) => c.args), [{ shape: 2.39 }]);
});

test("a player that goes away takes the small window with it, without full screen for nothing", async () => {
  await start();
  await press();
  calls.length = 0;
  await end();
  assert.equal(names().includes("window_pip_exit"), true);
  assert.equal(names().includes("window_fullscreen_enter"), false);
  assert.equal(small, false);
});

test("closing from the small window doesn't flash the whole screen", async () => {
  await start();
  await press();
  calls.length = 0;
  await act(async () => void (await pip.exitPip({ closing: true })));
  await end();
  assert.deepEqual(names(), ["window_pip_exit"]);
});

test("the next episode that is looked for has the whole screen again", async () => {
  await start();
  await press();
  await act(async () => root.render(createElement(SettingsProvider, null, createElement(() => (useFilmFullscreen(true), null)))),
  );
  await act(() => wait(700));
  assert.equal(small, false);
  assert.equal(full, true);
});

test("when it can't be small, it is as it was and the browser's own is tried", async () => {
  await start();
  fail = true;
  await press();
  assert.equal(full, true);
  assert.equal(pip.pipMode, false);
  assert.equal(calls.some((c) => c.cmd === "browser"), true);
});

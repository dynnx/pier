// Play, Back and the full screen button in a hurry, with a window that takes its time.
// A made-up Mac/Windows window: animation takes 700 ms, tao and AppKit flags as in fullscreen.rs + tao 0.37.1.
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
const ANIM = 700;
const w = { tao: false, appkit: false, moving: false, target: null as boolean | null, maximized: false, deco: true, saved: null as null | { max: boolean } };
const calls: string[] = [];
const resize = () => dom.window.dispatchEvent(new dom.window.Event("resize"));
function taoSet(v: boolean) {
  if (w.moving) return void (w.target = v);
  if (w.tao === v) return;
  w.tao = v; w.moving = true;
  if (v) w.appkit = true;
  const tick = setInterval(resize, 50);
  setTimeout(() => {
    clearInterval(tick); w.moving = false; w.appkit = v; if (!v) w.tao = false; resize();
    const t = w.target; w.target = null; if (t !== null) taoSet(t);
  }, ANIM);
}
const mac = { on: true };
const isFs = () => (mac.on ? w.appkit : w.tao);
const winSet = (v: boolean) => { w.tao = v; w.appkit = v; resize(); };
const set = (v: boolean) => (mac.on ? taoSet(v) : winSet(v));
(dom.window as any).__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
  transformCallback: () => 1,
  async invoke(c: string, a: any) {
    calls.push(c);
    switch (c) {
      case "window_fullscreen_enter": if (!isFs()) { w.saved ??= { max: w.maximized }; w.maximized = false; set(true); } return;
      case "window_fullscreen_exit": if (isFs()) set(false); if (w.saved?.max) w.maximized = true; w.saved = null; for (let i = 0; i < 40 && isFs(); i++) await wait(50); return;
      case "plugin:window|is_fullscreen": return w.tao;
      case "plugin:window|is_maximized": return w.maximized;
      case "plugin:window|toggle_maximize": w.maximized = !w.maximized; return;
      case "plugin:window|set_fullscreen": return set(a.value);
      case "plugin:window|set_decorations": w.deco = a.value; return;
      case "plugin:window|is_decorated": return w.deco;
      case "plugin:window|current_monitor": return { name: "a", position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 }, workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } }, scaleFactor: 1 };
      case "plugin:window|outer_position": return { x: 10, y: 10 };
      case "plugin:window|inner_size": return { width: 900, height: 700 };
    }
  },
};
for (const key of ["window", "document", "localStorage", "Event", "CustomEvent"] as const)
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : (dom.window as any)[key] });
const s = await import("../src/lib/fullscreen-state.ts");
const { borrowWindowFullscreen, followSystemFullscreen, fullscreenIsLent } = await import("../src/lib/window-fullscreen-loan.ts");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const save = (o: object) => dom.window.localStorage.setItem("harbor.settings", JSON.stringify({ keepFullscreenOnExit: true, ...o }));
const reset = async (o: object = {}) => {
  await wait(1200); await s.exitAnyFullscreen(); await wait(1600); if (s.getWindowFullscreen()) await s.exitAnyFullscreen(); await wait(1000);
  Object.assign(w, { tao: false, appkit: false, moving: false, target: null, maximized: false, deco: true, saved: null }); mac.on = true; save(o); calls.length = 0;
};
const play = () => { const b = borrowWindowFullscreen({ film: true }); const st = followSystemFullscreen(); return () => { st(); b(); }; };
for (const at of [50, 200, 400, 690, 900])
  test(`mac: back ${at} ms after Play gives the window back`, async () => {
    await reset(); const b = play(); await wait(at); b(); await wait(2500);
    assert.deepEqual([w.appkit, s.getWindowFullscreen()], [false, false]);
  });
for (const gap of [260, 350, 600, 900, 1100])
  test(`mac: Play again ${gap} ms after Back is full screen`, async () => {
    await reset(); const b = play(); await wait(1500); b(); await wait(gap); const c = play(); await wait(3500);
    const got = [w.appkit, s.getWindowFullscreen(), fullscreenIsLent()]; c(); await wait(2000);
    assert.deepEqual(got, [true, true, true]); assert.equal(w.appkit, false);
  });
for (const gap of [0, 200, 500])
  test(`mac: button twice ${gap} ms apart ends in full screen`, async () => {
    await reset(); const b = play(); await wait(1500); await s.toggleWindowFullscreen(); await wait(gap); await s.enterWindowFullscreen(true); await wait(3500);
    const got = [w.appkit, s.getWindowFullscreen()]; b(); await wait(2000);
    assert.deepEqual(got, [true, true]);
  });
for (const mode of ["fullscreen", "maximized", "borderless"])
  for (const max of [false, true])
    test(`windows ${mode}, maximised before=${max}: comes back the same`, async () => {
      await reset({ fullscreenMode: mode }); mac.on = false; w.maximized = max;
      const b = play(); await wait(400); const full = w.tao || !w.deco; b(); await wait(900);
      assert.deepEqual({ full, max: w.maximized, tao: w.tao, flag: s.getWindowFullscreen(), deco: w.deco }, { full: true, max, tao: false, flag: false, deco: mode === "borderless" ? w.deco : true });
    });
test("windows maximized mode: button to window and back leaves it right", async () => {
  await reset({ fullscreenMode: "maximized" }); mac.on = false; w.maximized = true; const b = play(); await wait(400);
  await s.toggleWindowFullscreen(); await wait(200); assert.equal(w.tao, false); assert.equal(w.maximized, true, "button"); b(); await wait(900); assert.equal(w.maximized, true, "after");
});
test("mac: fs before (green button), one Play and back keeps it", async () => {
  await reset(); taoSet(true); await wait(1500); s.setWindowFullscreen(true); const b = play(); await wait(500); b(); await wait(2500); assert.equal(w.appkit, true);
});
test("mac: green button out of fs during film: window after", async () => {
  await reset(); const b = play(); await wait(1500); taoSet(false); await wait(2500); assert.equal(s.getWindowFullscreen(), false); b(); await wait(1500); assert.equal(w.appkit, false);
});
test("50 opens leave no listener and no loan", async () => {
  await reset(); mac.on = false; for (let i = 0; i < 50; i++) { const b = play(); await wait(5); b(); } await wait(900);
  assert.deepEqual([w.tao, s.getWindowFullscreen()], [false, false]);
});

// Seen in the real app: the player tells itself "resize" about twelve times a second while it is
// full screen, so "wait until it is quiet" never came and the button stayed "Exit fullscreen".
const onMac = () => { (dom.window as any).__TAURI_OS_PLUGIN_INTERNALS__ = { platform: "macos" }; };
test("mac: a way out by macOS is noticed while the player keeps saying resize", async () => {
  onMac();
  await reset(); const b = play(); const noise = setInterval(resize, 80); await wait(1500); calls.length = 0;
  taoSet(false); await wait(2600); clearInterval(noise);
  const got = s.getWindowFullscreen(), put = calls.includes("window_fullscreen_exit"); b(); await wait(1500);
  assert.equal(got, false);
  assert.equal(put, true, "the window's own size and place come back too");
});
const press = (stop: boolean) => {
  const inside = dom.window.document.body, seen: boolean[] = [];
  const own = (e: Event) => { seen.push(e.defaultPrevented); if (stop) e.stopPropagation(); };
  const after = (e: Event) => { seen.push(e.defaultPrevented); };
  inside.addEventListener("keydown", own); dom.window.addEventListener("keydown", after);
  const e = new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  inside.dispatchEvent(e); inside.removeEventListener("keydown", own); dom.window.removeEventListener("keydown", after);
  return { kept: e.defaultPrevented, seen };
};
for (const stop of [false, true])
  test(`mac: Escape in full screen is Pier's alone (a menu that keeps it: ${stop})`, async () => {
    onMac();
    await reset(); assert.equal(press(stop).kept, false, "before");
    const b = play(); await wait(1500); const during = press(stop); b(); await wait(1600);
    assert.equal(during.kept, true, "macOS would leave full screen by itself");
    assert.ok(during.seen.every((prevented) => !prevented), "nobody in Pier sees it as used");
    assert.equal(press(stop).kept, false, "after");
  });

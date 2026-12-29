import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { beforeClosing, finishClosingWork } from "../src/lib/closing-work.ts";
import { keepRetroPlace } from "../src/lib/games/retro-keep.ts";

const code = readFileSync(
  new URL("../src-tauri/src/games/retro-player.js", import.meta.url),
  "utf8",
);

/** The built-in retro player with a pretend emulator, and what lands on disk. */
async function player(slow = 0, broken = false) {
  let now = 1_000_000;
  let tick = () => {};
  const disk = new Map<string, string>();
  const writes: string[] = [];
  const sent: string[] = [];
  const game = { save: "s1", place: 1 };
  const listeners: Record<string, ((event: any) => unknown)[]> = {};
  const on = (type: string, run: (event: any) => unknown) =>
    void (listeners[type] ??= []).push(run);
  const fire = (type: string, event: unknown = {}) =>
    Promise.all((listeners[type] ?? []).map((run) => run(event)));
  let answer = (_message: { type: string }) => {};
  const parent = {
    postMessage: (message: { type: string }) => {
      sent.push(message.type);
      answer(message);
    },
  };
  const document = {
    hidden: false,
    addEventListener: on,
    createElement: () => ({}),
    head: { append: (item: { onload: () => void }) => queueMicrotask(() => item.onload()) },
  };
  class EmulatorJS {
    paused = false;
    controls = {};
    gamepadSelection = [];
    controlMenu = { style: {} };
    elements = { parent: { focus() {} } };
    gameManager = {
      getSaveFile: () => new TextEncoder().encode(game.save),
      getState: () => new TextEncoder().encode(`place ${game.place}`),
      supportsStates: () => true,
      simulateInput() {},
    };
    pause() {
      this.paused = true;
    }
    play() {
      this.paused = false;
    }
    gamepadEvent() {}
    on() {}
  }
  const window: any = { addEventListener: on };
  const scope: any = {
    window,
    document,
    parent,
    EmulatorJS,
    Uint8Array,
    performance,
    queueMicrotask,
    Date: { now: () => now },
    setTimeout: () => 0,
    setInterval: (run: () => void) => ((tick = run), 0),
    structuredClone,
    fetch: async (name: string, init?: { body: Uint8Array }) => {
      if (init) {
        if (broken) return { ok: false, status: 507 };
        if (slow) await new Promise((done) => setTimeout(done, slow));
        const text = new TextDecoder().decode(init.body);
        writes.push(name);
        disk.set(name, text);
        // As embedded.rs: a place belongs to the save it was written with.
        if (name === "resume") disk.set("resume for", disk.get("save") ?? "");
        return { ok: true, status: 204 };
      }
      return name === "config.json"
        ? { ok: true, status: 200, json: async () => ({ id: "one", core: "gba", rom: "rom" }) }
        : { ok: false, status: 404 };
    },
  };
  // In a browser the names on window are names everywhere.
  const names = new Proxy(scope, {
    has: () => true,
    get: (target, key) => (key in target ? target[key] : (window[key] ?? (globalThis as any)[key])),
  });
  vm.runInNewContext(`(function (scope) { with (scope) { ${code} } })`, {})(names);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  await settle();
  await window.EJS_onGameStart();
  return {
    game,
    writes,
    sent,
    emulator: () => window.EJS_emulator,
    /** The player as the page around it sees it. */
    asFrame: (hear: (message: { type: string }) => void) => {
      answer = hear;
      return {
        postMessage: (data: unknown) => void fire("message", { source: parent, data }),
      };
    },
    /** Where the game starts when it is opened again. */
    opensAt: () =>
      disk.has("resume") && disk.get("resume for") === disk.get("save")
        ? disk.get("resume")
        : "the save",
    message: async (type: string) => {
      await fire("message", {
        source: parent,
        data: { channel: "harbor-retro", id: "one", type },
      });
      await settle();
    },
    key: async (key: string) => {
      await fire("keydown", { key, preventDefault() {}, stopImmediatePropagation() {} });
      await settle();
    },
    hide: async () => {
      document.hidden = true;
      await fire("visibilitychange");
      await settle();
    },
    /** Seconds of playing, with the player's own timer of 15 seconds. */
    pass: async (seconds: number) => {
      for (let left = seconds; left > 0; left -= 15) {
        now += 15_000;
        tick();
        await settle();
      }
    },
  };
}

test("a pause, by the app or a key, and hiding the window keep the exact place", async () => {
  for (const act of ["message", "key", "hide"] as const) {
    const h = await player();
    h.game.place = 42;
    if (act === "message") await h.message("pause");
    else if (act === "key") await h.key("Escape");
    else await h.hide();
    assert.equal(h.opensAt(), "place 42", act);
    assert.equal(h.sent.includes("save-error"), false);
  }
});

test("a game that is closed or crashes while playing loses a minute at most", async () => {
  const h = await player();
  for (let minute = 2; minute < 6; minute++) {
    h.game.place = minute;
    await h.pass(75);
    assert.equal(h.opensAt(), `place ${minute}`);
  }
  assert.ok(h.writes.filter((name) => name === "resume").length <= 6);
});

test("when the game's own save changes, the place is written with it", async () => {
  const h = await player();
  await h.pass(30);
  h.game.save = "s2";
  h.game.place = 9;
  await h.pass(15);
  assert.equal(h.opensAt(), "place 9");
});

test("a paused game does not write its place again and again", async () => {
  const h = await player();
  await h.message("pause");
  const before = h.writes.filter((name) => name === "resume").length;
  await h.pass(180);
  assert.equal(h.writes.filter((name) => name === "resume").length, before);
  assert.equal(h.opensAt(), "place 1");
});

test("closing Pier in the middle of a game waits until the place is written", async () => {
  const before = globalThis.window;
  try {
    for (const broken of [false, true]) {
      const page = new EventTarget();
      globalThis.window = page as never;
      const h = await player(60, broken);
      h.game.place = 77;
      const frame = h.asFrame((data) => {
        const event = Object.assign(new Event("message"), { data, origin: "http://game" });
        page.dispatchEvent(Object.defineProperty(event, "source", { value: frame }));
      });
      const off = beforeClosing(() => keepRetroPlace(frame as never, "http://game", "one"));
      const start = performance.now();
      await finishClosingWork();
      off();
      assert.ok(performance.now() - start < 800, "it goes on as soon as the player answers");
      assert.equal(h.opensAt(), broken ? "the save" : "place 77");
      assert.equal(h.sent.at(-1), broken ? "save-error" : "kept");
    }
    await keepRetroPlace(null, "http://game", "one");
  } finally {
    globalThis.window = before;
  }
});

test("the game's page has Pier wait for it", () => {
  const page = readFileSync(
    new URL("../src/views/games/game-retro-player.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /if \(!detached\) return beforeClosing\(keep\);/);
});

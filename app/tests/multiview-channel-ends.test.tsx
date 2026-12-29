import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act } from "./helpers/picker-dom";

/** Stand-ins for the two players: they load nothing, and the tests say what they report. */
class Player {
  static made: Player[] = [];
  on: (event: string, heard: (...of: unknown[]) => void) => void;
  heard = new Map<string, (...of: unknown[]) => void>();
  levels: unknown[] = [];
  started = 0;
  gone = false;
  constructor(readonly kind: string) {
    this.on = (event, heard) => void this.heard.set(event, heard);
    Player.made.push(this);
  }
  say(event: string, data?: unknown) {
    this.heard.get(event)?.(event, data);
  }
  startLoad() {
    this.started++;
  }
  destroy() {
    this.gone = true;
  }
  loadSource() {}
  attachMedia() {}
  attachMediaElement() {}
  detachMediaElement() {}
  load() {}
  unload() {}
  pause() {}
  async play() {}
}
Reflect.set(globalThis, "__Player", Player);
const STANDINS: Record<string, string> = {
  "hls.js": `
    export default class Hls extends globalThis.__Player {
      static isSupported = () => true;
      static Events = { MANIFEST_PARSED: "parsed", ERROR: "error" };
      static ErrorDetails = { MANIFEST_LOAD_TIMEOUT: "slow list" };
      static ErrorTypes = { NETWORK_ERROR: "network", MEDIA_ERROR: "media" };
      constructor() { super("hls"); }
    }`,
  "mpegts.js": `
    export default {
      isSupported: () => true,
      createPlayer: () => new globalThis.__Player("ts"),
      Events: { ERROR: "error", LOADING_COMPLETE: "complete" },
    };`,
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
Object.assign(window.HTMLMediaElement.prototype, {
  play: async () => {},
  pause() {},
  load() {},
});
let loaded = 0;
Object.defineProperty(window.HTMLMediaElement.prototype, "buffered", {
  get: () => ({ length: loaded }),
});

const { createRoot } = await import("react-dom/client");
const { MultiPlayer } = await import("../src/views/multiview/multi-player");
const LOST = { fatal: true, type: "network" };

async function tile(url: string, step: (video: HTMLVideoElement) => void) {
  Player.made = [];
  loaded = 0;
  let errors = 0;
  const root = createRoot(document.getElementById("root")!);
  await act(() => root.render(<MultiPlayer url={url} muted onError={() => errors++} />));
  await act(async () => {
    step(document.querySelector("video")!);
    await new Promise((done) => setTimeout(done, 5));
  });
  await act(() => root.unmount());
  return errors;
}
const ended = (video: HTMLVideoElement) => video.dispatchEvent(new window.Event("ended"));

test("a channel whose server closes the connection is opened again (BUG 468)", async () => {
  const reached = await tile("http://tv.example/7.ts", (video) => {
    loaded = 1;
    Player.made[0].say("complete");
    ended(video);
  });
  assert.equal(reached, 1);
  assert.equal(await tile("http://tv.example/7.ts", () => Player.made[0].say("complete")), 1);
  assert.equal(await tile("http://tv.example/7.m3u8", ended), 1);
  assert.equal(await tile("http://tv.example/film.mp4", ended), 0, "a file has an end");
});

test("a dead list is reported, a channel that lost its line goes on (BUG 469)", async () => {
  const url = "http://tv.example/dead.m3u8";
  assert.equal(await tile(url, () => Player.made[0].say("error", LOST)), 1);
  assert.ok(Player.made[0].gone);
  const known = await tile(url, () => {
    Player.made[0].levels = [{}];
    Player.made[0].say("error", LOST);
  });
  assert.equal(known, 0);
  assert.equal(Player.made[0].started, 1);
});

test("an address without an ending is tried as the channel itself (BUG 469)", async () => {
  const url = "http://tv.example/user/pass/123";
  const kinds = () => Player.made.map((p) => p.kind);
  const slow = { fatal: false, type: "network", details: "slow list" };
  assert.equal(await tile(url, () => Player.made[0].say("error", slow)), 0);
  assert.deepEqual(kinds(), ["hls", "ts"]);
  assert.equal(await tile(url, () => {}), 0);
  assert.deepEqual(kinds(), ["ts"], "known from then on");
  assert.equal(await tile(url, () => Player.made[0].say("error", LOST)), 1);
  await tile(url, () => {});
  assert.deepEqual(kinds(), ["hls"], "and looked at afresh when that failed");
});

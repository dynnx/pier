import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { PlayerBridge } from "../src/lib/player/bridge.ts";
import {
  homeAllowed,
  homeDevices,
  setHomeAllowed,
  HOME_ALLOWED_KEY,
} from "../src/lib/player/home-allowed.ts";
import {
  askingFirst,
  currentHomeAsk,
  NotOpened,
  type HomeStop,
} from "../src/lib/player/home-ask.ts";
import { setPlaybackClock } from "../src/lib/player/playback-clock.ts";
import { claimCastSession, stopCastOwner } from "../src/lib/cast-ownership.ts";
import { namedAddresses } from "../src/lib/player/home-way.ts";
import { noteListed } from "../src/lib/iptv/listed.ts";
import { joinedAddress } from "../src/lib/video-sites/streams.ts";

const HOME = "192.168.1.5:8080";
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const kept = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
    key: (at: number) => [...kept.keys()][at] ?? null,
    get length() {
      return kept.size;
    },
  },
});
beforeEach(() => kept.clear());

function player(behind: (url: string) => Promise<string | null>) {
  const opened: string[] = [];
  const starts: (number | undefined)[] = [];
  let destroyed = 0;
  let stop: (stop: HomeStop) => void = () => {};
  const bridge = askingFirst(
    {
      load: async (src: { url: string; startAtSec?: number }) => {
        opened.push(src.url);
        starts.push(src.startAtSec);
      },
      destroy: () => void destroyed++,
    } as unknown as PlayerBridge,
    behind,
    (stopped) => {
      stop = stopped;
      return () => (stop = () => {});
    },
  );
  return { bridge, opened, starts, stop: (one: HomeStop) => stop(one), destroyed: () => destroyed };
}

const leads = async (url: string) => (url.includes("home") ? HOME : null);

test("a video that stays outside opens without a question", async () => {
  const p = player(leads);
  await p.bridge.load({ url: "https://site.test/film" });
  assert.deepEqual(p.opened, ["https://site.test/film"]);
  assert.equal(currentHomeAsk(), null);
});

test("one that leads into the home opens only after a yes", async () => {
  const p = player(leads);
  const load = p.bridge.load({ url: "https://site.test/home" });
  await settle();
  assert.equal(currentHomeAsk()?.address, HOME);
  assert.deepEqual(p.opened, []);
  currentHomeAsk()?.answer(true);
  await load;
  assert.deepEqual(p.opened, ["https://site.test/home"]);
  assert.equal(currentHomeAsk(), null);
});

test("a no opens nothing, and the caller learns of it", async () => {
  const p = player(leads);
  const load = p.bridge.load({ url: "https://site.test/home" });
  await settle();
  currentHomeAsk()?.answer(false);
  await assert.rejects(load, NotOpened);
  assert.deepEqual(p.opened, []);
});

test("the sound of a joined video is looked at too", async () => {
  const p = player(leads);
  void p.bridge.load({ url: joinedAddress("https://site.test/film", "https://site.test/home") });
  await settle();
  assert.equal(currentHomeAsk()?.address, HOME);
  p.bridge.destroy();
});

test("another video, or leaving the player, takes the question away", async () => {
  const p = player(leads);
  const first = p.bridge.load({ url: "https://site.test/home" });
  await settle();
  await p.bridge.load({ url: "https://site.test/film" });
  await first;
  assert.equal(currentHomeAsk(), null);
  assert.deepEqual(p.opened, ["https://site.test/film"]);

  void p.bridge.load({ url: "https://site.test/home" });
  await settle();
  p.bridge.destroy();
  assert.equal(currentHomeAsk(), null);
  assert.equal(p.destroyed(), 1);
  await settle();
  assert.deepEqual(p.opened, ["https://site.test/film"]);
});

test("a yes is kept for its address, and can be taken back and given again", () => {
  setHomeAllowed(HOME, true);
  assert.deepEqual(JSON.parse(localStorage.getItem(HOME_ALLOWED_KEY)!), [HOME]);
  assert.deepEqual(homeDevices(), [{ address: HOME, on: true }]);
  setHomeAllowed(HOME, false);
  assert.deepEqual(homeAllowed(), []);
  assert.deepEqual(homeDevices(), [{ address: HOME, on: false }]);
  setHomeAllowed(HOME, true);
  assert.deepEqual(homeAllowed(), [HOME]);
  localStorage.setItem(HOME_ALLOWED_KEY, "broken");
  assert.deepEqual(homeAllowed(), []);
});

test("servers set up in Pier are named", () => {
  localStorage.setItem(
    "harbor.media-server.connections.v1",
    JSON.stringify([{ id: "a", profileId: "x", origin: "http://192.168.1.9:8096" }]),
  );
  localStorage.setItem(
    "harbor.own-servers.v1",
    JSON.stringify([
      { id: "k", kind: "komga", name: "K", baseUrl: "http://192.168.1.8:25600", auth: "none" },
    ]),
  );
  const named = namedAddresses();
  assert.ok(named.includes("http://192.168.1.9:8096"));
  assert.ok(named.includes("http://192.168.1.8:25600"));
});

test("only a channel from an added list goes unasked, not what an add-on calls live", async () => {
  const p = player(leads);
  void p.bridge.load({ url: "https://site.test/home", isLive: true });
  await settle();
  assert.equal(currentHomeAsk()?.address, HOME);
  p.bridge.destroy();

  noteListed("https://list.test/home");
  await p.bridge.load({ url: "https://list.test/home", isLive: true });
  assert.deepEqual(p.opened, ["https://list.test/home"]);
});

const FILM = "https://site.test/film";
const STOP: HomeStop = { url: FILM, relay: "one-relay", address: HOME };

test("a site that sends the player home later is asked about, and the film goes on there", async () => {
  const p = player(leads);
  await p.bridge.load({ url: FILM, startAtSec: 5 });
  setPlaybackClock(90, 90);
  p.stop({ ...STOP, url: "https://site.test/another" });
  assert.equal(currentHomeAsk(), null, "that one isn't playing");
  p.stop(STOP);
  p.stop(STOP);
  assert.deepEqual([currentHomeAsk()?.address, currentHomeAsk()?.url], [HOME, FILM]);
  currentHomeAsk()?.answer(true);
  await settle();
  assert.deepEqual(p.opened, [FILM, FILM]);
  assert.deepEqual(p.starts, [5, 90]);
  setPlaybackClock(0, 0);
});

test("a no to that opens nothing again", async () => {
  const p = player(leads);
  await p.bridge.load({ url: "http://127.0.0.1:5000/s/one-relay" });
  p.stop(STOP);
  currentHomeAsk()?.answer(false);
  await settle();
  assert.equal(p.opened.length, 1);
  p.bridge.destroy();
  p.stop(STOP);
  assert.equal(currentHomeAsk(), null);
});

test("a cast has its own error and is not asked about here", async () => {
  const p = player(leads);
  await p.bridge.load({ url: FILM });
  await claimCastSession("video", async () => {});
  p.stop(STOP);
  assert.equal(currentHomeAsk(), null);
  await stopCastOwner("video");
});

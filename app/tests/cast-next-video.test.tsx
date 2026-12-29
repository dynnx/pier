import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";

// Another channel or episode during a cast: the TV kept the old one while the computer played
// the new one aloud, and the old one's place could be saved for the new one.
const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
const tv: any[] = [];
let position = 1200;
let stopFails = false;
let lost = false;
let refusal = "";
(dom.window as any).__TAURI_INTERNALS__ = {
  invoke: async (name: string, args: any) => {
    if (name === "cast_status") {
      if (lost) throw new Error("no answer");
      return { position_sec: position, player_state: "PLAYING", connected: true };
    }
    if (!name.startsWith("cast_")) return null;
    tv.push([name, args?.args?.url, args?.args?.startTimeSec]);
    if (name === "cast_stop" && stopFails) throw new Error("the TV refuses");
    if (name === "cast_load" && refusal) throw new Error(refusal);
    return null;
  },
  transformCallback: () => 0,
  metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
};
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const { useCastSession } = await import("../src/views/player/hooks/use-cast-session");
const { useBridgeLoad } = await import("../src/views/player/hooks/use-bridge-load");
const { usePendingSeekApply } = await import("../src/views/player/hooks/use-pending-seek-apply");
const { CHILD_CANT_PLAY } = await import("../src/lib/debrid/stopped");
const { SettingsProvider } = await import("../src/lib/settings");
const { emptySnapshot } = await import("../src/lib/player/bridge");
const { useCastHandoff } = await import("../src/views/player/hooks/use-cast-handoff").catch(() => ({
  useCastHandoff: () => null as any,
}));

const DEVICE = { id: "tv", name: "TV", host: "192.0.2.5", port: 8009, kind: "chromecast" } as any;
const settle = (ms = 30) =>
  act(async () => {
    await new Promise((done) => setTimeout(done, ms));
  });
const episode = (n: number, extra = {}) =>
  ({
    url: `/films/e${n}.mkv`,
    title: `Episode ${n}`,
    meta: { id: "tt100", type: "series", name: "Show" },
    episode: { season: 1, episode: n },
    startFromZero: true,
    ...extra,
  }) as any;
const channel = (n: number) =>
  ({
    url: `http://192.0.2.9/${n}.ts`,
    title: `Channel ${n}`,
    isLive: true,
    meta: { id: `iptv:list::${n}`, type: "tv", name: `Channel ${n}` },
  }) as any;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  tv.length = 0;
  position = 1200;
  stopFails = false;
  lost = false;
  refusal = "";
  localStorage.removeItem("harbor.profiles.v1");
});

async function player(first: any) {
  const here: any[] = [];
  const subs = new Set<(snap: any) => void>();
  let failLoad = false;
  const snap = { ...emptySnapshot, audioTracks: [{ id: "1", selected: true }], durationSec: 3000 };
  const bridge = {
    load: async (src: any) => {
      here.push(["load", src.url, !!src.startPaused, src.startAtSec]);
      if (failLoad) throw new Error("gone");
    },
    play: async () => void here.push(["play"]),
    pause: () => void here.push(["pause"]),
    seek: (sec: number) => void here.push(["seek", sec]),
    capabilities: () => ({ engine: "mpv", external: false }),
    subscribe: (fn: any) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  } as any;
  let session: any;
  function Player({ src }: { src: any }) {
    const bridgeRef = useRef(bridge);
    const snapRef = useRef<any>(snap);
    const no = useRef(false);
    session = useCastSession(bridgeRef, snapRef);
    const handoff = useCastHandoff({
      leaveForNext: session.leaveForNext,
      isVideoCasting: session.isVideoCasting,
      snapRef,
      pick: (device: any, start: any) =>
        session.pickCastDevice(
          device,
          { url: src.url, title: src.title, startTimeSec: start.startSec },
          () => bridge.pause("cast"),
        ),
    });
    const castHandoffRef = useRef<any>(null);
    castHandoffRef.current = handoff;
    const load = useBridgeLoad({
      bridgeRef,
      inRoomRef: no,
      isHostRef: no,
      bridgeReady: true,
      bridgeKey: "mpv",
      src,
      transcodedUrl: null,
      season: src.episode?.season,
      episode: src.episode?.episode,
      authKey: null,
      castHandoffRef,
    } as any);
    usePendingSeekApply({
      ...load,
      durationSec: 3000,
      bridgeRef,
      inRoomRef: no,
      preserveExactPosition: true,
      onTv: () => castHandoffRef.current?.busy() ?? false,
    } as any);
    return null;
  }
  root = createRoot(dom.window.document.getElementById("root")!);
  const show = async (src: any) => {
    await act(async () =>
      root!.render(
        <SettingsProvider>
          <Player src={src} />
        </SettingsProvider>,
      ),
    );
    await settle();
  };
  await show(first);
  return {
    here,
    show,
    session: () => session,
    failNext: () => (failLoad = true),
    tellPosition: (positionSec: number) =>
      act(async () => subs.forEach((fn) => fn({ ...snap, status: "playing", positionSec }))),
    cast: async (url: string) => {
      await act(async () => {
        await session.pickCastDevice(DEVICE, { url, title: "", startTimeSec: 1200 });
      });
      await settle();
      here.length = 0;
      tv.length = 0;
    },
  };
}

test("the next episode goes to the TV from its own start, and stays silent here", async () => {
  const p = await player(episode(1));
  assert.deepEqual(p.here.at(-1), ["play"], "without a TV it plays here");
  await p.cast("/films/e1.mkv");
  assert.equal(p.session().castPositionSec, 1200);
  await p.show(episode(2));
  await settle();
  assert.deepEqual(
    tv.filter(([name]) => name === "cast_load"),
    [["cast_load", "/films/e2.mkv", 0]],
  );
  assert.equal(tv[0][0], "cast_stop");
  assert.deepEqual(
    p.here.filter(([name]) => name === "play" || name === "seek"),
    [],
  );
  assert.equal(p.here[0][2], true, "loads paused");
  assert.equal(p.session().castDevice?.id, "tv");
});

test("another channel follows to the TV", async () => {
  const p = await player(channel(1));
  await p.cast(channel(1).url);
  await p.show(channel(2));
  await settle();
  assert.equal(tv.find(([name]) => name === "cast_load")?.[1], channel(2).url);
  assert.equal(p.here.filter(([name]) => name === "play").length, 0);
});

test("a saved place in the next episode is where the TV starts, not the old one's", async () => {
  const p = await player(episode(1));
  await p.cast("/films/e1.mkv");
  await p.show(episode(2, { startFromZero: false, startPositionMs: 300_000 }));
  await p.tellPosition(300);
  await settle();
  assert.deepEqual(
    tv.find(([name]) => name === "cast_load"),
    ["cast_load", "/films/e2.mkv", 300],
  );
  assert.equal(p.here.filter(([name]) => name === "play").length, 0);
});

test("a quick second change leaves only the last one on the TV", async () => {
  const p = await player(channel(1));
  await p.cast(channel(1).url);
  await act(async () => p.show(channel(2)));
  await p.show(channel(3));
  await settle(200);
  assert.equal(tv.filter(([name]) => name === "cast_load").at(-1)?.[1], channel(3).url);
  assert.equal(p.session().castDevice?.id, "tv");
  assert.equal(p.here.filter(([name]) => name === "play").length, 0);
});

test("an episode that doesn't load leaves the TV free", async () => {
  const p = await player(episode(1));
  await p.cast("/films/e1.mkv");
  p.failNext();
  await p.show(episode(2));
  await settle();
  assert.deepEqual(
    tv.map(([name]) => name),
    ["cast_stop"],
  );
  assert.equal(p.session().castDevice, null);
});

test("a TV that refuses to stop gets no second film over it", async () => {
  const p = await player(episode(1));
  await p.cast("/films/e1.mkv");
  stopFails = true;
  await p.show(episode(2));
  await settle();
  assert.equal(tv.filter(([name]) => name === "cast_load").length, 0);
  assert.match(String(p.session().castError), /refuses/);
  assert.equal(p.here.filter(([name]) => name === "seek").length, 0);
});

test("without a TV the next episode plays here as before", async () => {
  const p = await player(episode(1));
  p.here.length = 0;
  await p.show(episode(2));
  assert.deepEqual(p.here, [["load", "/films/e2.mkv", false, undefined], ["play"]]);
  assert.deepEqual(tv, []);
});

test("one missed answer from the TV is forgotten once it answers again", async () => {
  const p = await player(episode(1));
  await p.cast("/films/e1.mkv");
  lost = true;
  await settle(1100);
  assert.match(String(p.session().castError), /no answer/);
  lost = false;
  await settle(1100);
  assert.equal(p.session().castError, null);
});

test("a child is not told why a cast was refused, a grown-up is", async () => {
  const p = await player(episode(1));
  const why = "This site leads to 192.0.2.77, a device at home";
  for (refusal of [why, "ffmpeg is missing"]) {
    localStorage.setItem(
      "harbor.profiles.v1",
      JSON.stringify({ activeId: "kid", profiles: [{ id: "kid", kid: { age: 6 } }] }),
    );
    await p.cast("/films/e1.mkv");
    assert.equal(p.session().castError, CHILD_CANT_PLAY);
    assert.equal(p.session().castErrorInfo, null);
    assert.equal(p.session().castDevice, null);
  }
  localStorage.removeItem("harbor.profiles.v1");
  refusal = why;
  await p.cast("/films/e1.mkv");
  assert.match(String(p.session().castError), /192\.0\.2\.77/);
});

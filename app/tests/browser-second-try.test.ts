import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after } from "node:test";
import { JSDOM } from "jsdom";
import type { PlayerSnapshot } from "../src/lib/player/bridge.ts";

const dom = new JSDOM("<!doctype html><div id=host></div><div id=app></div>", {
  pretendToBeVisual: true,
  url: "http://pier.test/",
});
const page = dom.window as unknown as Record<string, unknown>;
for (const name of [
  "document",
  "location",
  "Event",
  "EventTarget",
  "HTMLElement",
  "HTMLMediaElement",
  "AbortController",
  "AbortSignal",
])
  (globalThis as Record<string, unknown>)[name] = page[name];
Object.assign(globalThis, {
  window: dom.window,
  self: dom.window,
  MediaError: { MEDIA_ERR_NETWORK: 2 },
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
});

/**
 * A film or channel in a <video>, which plays only when it is told to. `fails` has the loads, from
 * 1, that end in an error; the others work.
 */
const site = { fails: (_load: number) => false, asked: [] as string[], starts: 0 };
let running = false;
let ready = false;
let over = false;
let at = 0;
let failure: { code: number; message: string } | null = null;
let video: HTMLMediaElement | null = null;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const tell = (name: string) => video?.dispatchEvent(new dom.window.Event(name));
const stop = () => {
  if (!running) return;
  running = false;
  setTimeout(() => tell("pause"));
};
const breaks = () => {
  failure = { code: 2, message: "down" };
  tell("error");
};

const media = dom.window.HTMLMediaElement.prototype;
const set = (name: string, get: () => unknown, put?: (value: never) => void) =>
  Object.defineProperty(media, name, { configurable: true, get, set: put });
set("error", () => failure);
set("paused", () => !running);
set("ended", () => over);
set("readyState", () => (ready ? 4 : 0));
set("videoWidth", () => (ready ? 1280 : 0));
set("duration", () => (ready ? 5400 : Number.NaN));
set(
  "currentTime",
  () => at,
  (sec: number) => {
    at = sec;
  },
);
Object.defineProperty(media, "src", {
  configurable: true,
  get() {
    return this.getAttribute("src") ?? "";
  },
  set(this: HTMLMediaElement, url: string) {
    this.setAttribute("src", url);
    video = this;
    running = false;
    ready = false;
    over = false;
    at = 0;
    failure = null;
    const load = site.asked.push(url);
    setTimeout(() => {
      if (site.asked.length !== load) return;
      if (site.fails(load)) return breaks();
      ready = true;
      tell("loadedmetadata");
      tell("canplay");
    }, 20);
  },
});
media.load = () => {};
media.pause = stop;
media.play = async () => {
  if (running) return;
  const load = site.asked.length;
  running = true;
  tell("play");
  while (!ready && !failure && running && load === site.asked.length) await wait(5);
  if (failure || load !== site.asked.length || !running) {
    if (load === site.asked.length) running = false;
    throw new Error("stopped");
  }
  site.starts += 1;
  tell("playing");
};

// The picture-in-picture window inlines a stylesheet, which only Vite can load.
const hooks = registerHooks({
  resolve: (specifier, context, next) =>
    specifier.endsWith("/pip")
      ? { url: "data:text/javascript,export const mountCustomPip = () => {};", shortCircuit: true }
      : specifier === "@/lib/settings" && context.parentURL?.includes("/use-bridge-load.")
        ? {
            url: "data:text/javascript,const settings = {}; export const useSettings = () => ({ settings });",
            shortCircuit: true,
          }
        : next(specifier, context),
});
const [
  { createHtml5Bridge },
  { useAutoRetry },
  { useBridgeLoad },
  { useRoomSync },
  { useLobbyGate },
  { emptySnapshot },
  { setPlaybackClock },
  react,
  { createRoot },
] = await Promise.all([
    import("../src/lib/player/html5/bridge.ts"),
    import("../src/views/player/hooks/use-auto-retry.ts"),
    import("../src/views/player/hooks/use-bridge-load.ts"),
    import("../src/views/player/hooks/use-room-sync.ts"),
    import("../src/views/player/hooks/use-lobby-gate.ts"),
    import("../src/lib/player/bridge.ts"),
    import("../src/lib/player/playback-clock.ts"),
    import("react"),
    import("react-dom/client"),
  ]).finally(() => hooks.deregister());

const channel = { url: "https://tv.test/channel", id: "iptv:one", type: "tv" };
const film = { url: "https://films.test/film.mp4", id: "tt1", type: "movie" };

/** A player as the app has it: the browser's bridge with Pier's own second tries. */
async function watch(
  { url, id, type }: typeof film,
  fails: (load: number) => boolean,
  job: (player: {
    bridge: ReturnType<typeof createHtml5Bridge>;
    snap: () => PlayerSnapshot;
    until: (done: () => boolean, seconds?: number) => Promise<void>;
    error: () => unknown;
  }) => Promise<void>,
) {
  Object.assign(site, { fails, asked: [], starts: 0 });
  running = false;
  ready = false;
  at = 0;
  failure = null;
  setPlaybackClock(0, 0);
  const src = { url, meta: { id, type, name: "One" }, subtitles: [] };
  const bridge = createHtml5Bridge();
  bridge.attach(dom.window.document.getElementById("host")!);
  let snap: PlayerSnapshot = emptySnapshot;
  let sourceError: unknown = null;
  function Player() {
    const [now, change] = react.useState(emptySnapshot);
    react.useEffect(
      () =>
        bridge.subscribe((next) => {
          snap = next;
          if (next.status === "playing") setPlaybackClock(next.positionSec, 0);
          change({ ...next });
        }),
      [],
    );
    sourceError = useAutoRetry({
      bridgeRef: react.useRef(bridge),
      src,
      snap: now,
      stremioServerTranscode: false,
      instantPlay: false,
      inRoom: false,
      debrids: [],
      selfFrameReadyRef: react.useRef(false),
      openPicker: () => {},
      engineFailure: false,
      isP2pEngine: false,
      engineStats: null,
    } as never).sourceError;
    return null;
  }
  const root = createRoot(dom.window.document.getElementById("app")!);
  root.render(react.createElement(Player));
  try {
    await wait(30);
    await bridge.load({ url, isLive: type === "tv" });
    void bridge.play();
    await job({
      bridge,
      snap: () => snap,
      error: () => sourceError,
      until: async (done, seconds = 6) => {
        for (let i = 0; i < seconds * 50 && !done(); i++) await wait(20);
        assert.ok(done(), `${snap.status}, asked ${site.asked.length} times`);
      },
    });
  } finally {
    root.unmount();
    bridge.destroy();
  }
}
after(() => dom.window.close());

for (const [name, what] of Object.entries({ film, channel })) {
  test(`in a browser, a ${name} that is back at Pier's own second try plays`, () =>
    watch(what, (load) => load === 1, async ({ snap, until }) => {
      await until(() => site.starts > 0);
      await wait(300);
      assert.equal(snap().status, "playing");
      assert.deepEqual([site.asked.length, site.starts], [2, 1]);
    }));

  for (const [how, fails] of Object.entries({
    twice: (load: number) => load <= 2,
    always: () => true,
  }))
    test(`a ${name} that fails ${how} ends in the usual error, not in a loop`, () =>
      watch(what, fails, async ({ snap, until, error }) => {
        await until(() => site.asked.length === 2 && snap().status === "error");
        await wait(5000);
        assert.equal(snap().status, "error");
        assert.deepEqual([site.asked.length, site.starts], [2, 0]);
        // A channel shows its own card from the error itself.
        if (what === film) assert.ok(error());
      }));

  test(`a paused ${name} stays paused when it is opened again`, () =>
    watch(what, () => false, async ({ bridge, snap, until }) => {
      await until(() => site.starts > 0);
      bridge.pause();
      await until(() => snap().status === "paused");
      breaks();
      await until(() => site.asked.length === 2 && snap().status === "paused");
      await wait(300);
      assert.deepEqual([running, site.starts], [false, 1]);
      await bridge.play();
      assert.deepEqual([running, site.starts], [true, 2]);
    }));

  test(`a ${name} paused while it is opened again does not start`, () =>
    watch(what, (load) => load === 1, async ({ bridge, until }) => {
      await until(() => site.asked.length === 2);
      bridge.pause();
      await wait(500);
      assert.deepEqual([running, site.starts], [false, 0]);
    }));
}

test("a pause with the media keys counts as well", () =>
  watch(film, () => false, async ({ snap, until }) => {
    await until(() => site.starts > 0);
    video!.pause();
    await until(() => snap().status === "paused");
    breaks();
    await until(() => site.asked.length === 2 && ready);
    await wait(300);
    assert.equal(running, false);
  }));

test("a film that breaks off goes on where it was, or where somebody had just jumped to", () =>
  watch(film, () => false, async ({ bridge, snap, until }) => {
    await until(() => snap().status === "playing");
    for (const [load, sec] of [600, 3000].entries()) {
      bridge.seek(sec);
      tell("timeupdate");
      await wait(1500);
      breaks();
      await until(() => site.asked.length === load + 2 && snap().status === "playing" && ready, 9);
      assert.equal(at, sec);
    }
    assert.equal(site.starts, 3);
  }));

test("a source chosen while the old one is being opened again is the one that counts", async () => {
  for (const startPaused of [false, true])
    await watch(film, (load) => load === 1, async ({ bridge, until }) => {
      await until(() => site.asked.length === 2);
      const next = bridge.load({ url: "https://films.test/other.mp4", startAtSec: 90, startPaused });
      await next;
      if (!startPaused) await bridge.play();
      await wait(500);
      assert.equal(site.asked.at(-1), "https://films.test/other.mp4");
      assert.deepEqual([running, at, site.starts], [!startPaused, 90, startPaused ? 0 : 1]);
    });
});

/**
 * Watch Together: the player with its real room hooks. The first episode runs, then the host picks
 * the next one in the player's own list. The relay's word that the room waits again comes 200 ms late.
 */
async function room(
  role: "host" | "guest",
  firstEpisode: "running" | "ended" | "paused",
  job: (room: {
    wait: typeof wait;
    startRoom: () => void;
    playing: (positionSeconds: number) => void;
  }) => Promise<void>,
) {
  Object.assign(site, { fails: () => false, asked: [], starts: 0 });
  running = ready = over = false;
  at = 0;
  failure = null;
  setPlaybackClock(0, 0);
  const isHost = role === "host";
  const bridge = createHtml5Bridge();
  bridge.attach(dom.window.document.getElementById("host")!);
  const episode = (number: number) => ({
    url: `https://films.test/${number}.mp4`,
    meta: { id: "tt5", type: "series", name: "Five" },
    episode: { season: 1, episode: number },
    startFromZero: true,
    subtitles: [],
  });
  let relay: Record<string, unknown> = {
    participants: ["host", "guest"].map((id) => ({ id, name: id, ready: true })),
    participantStatus: {},
    relayVersion: 13,
    hostClientId: "host",
    started: true,
    syncState: null,
  };
  let say = (_patch: Record<string, unknown>) => {};
  let next = () => {};
  let hear = (_state: unknown) => {};
  let lobby: ReturnType<typeof useLobbyGate>;
  const nothing = () => {};
  const listen = (cb: typeof hear) => ((hear = cb), nothing);
  const deaf = () => nothing;
  const markReady = nothing;
  const startRoom = () => say({ started: true });
  function Player() {
    const [src, pick] = react.useState(() => episode(1));
    const [snapshot, setSnapshot] = react.useState(relay);
    const [now, change] = react.useState(emptySnapshot);
    const [hasStarted, setHasStarted] = react.useState(true);
    const bridgeRef = react.useRef(bridge);
    next = () => pick(episode(2));
    say = (patch) => setSnapshot((relay = { ...relay, ...patch }));
    react.useEffect(
      () =>
        bridge.subscribe((to) => {
          if (to.status === "playing") setPlaybackClock(to.positionSec, 0);
          change({ ...to });
        }),
      [],
    );
    const shared = {
      inRoom: true,
      isHost,
      hasStarted,
      setHasStarted,
      roomSnapshot: snapshot,
      bridgeRef,
      suppressOutgoingFor: nothing,
      startRoom,
    };
    const sync = useRoomSync({
      ...shared,
      selfFrameReadyRef: react.useRef(false),
      clientId: role,
      src,
      snap: now,
      hostSourceRef: react.useRef(null),
      guestPickRef: react.useRef(false),
      publishState: nothing,
      onIncomingState: listen,
      onIncomingCommand: deaf,
      markReady,
      setForeignNotice: nothing,
    } as never);
    lobby = useLobbyGate({
      ...shared,
      startTogether: sync.startTogether,
      autoStart: false,
      initialSyncDoneRef: sync.initialSyncDoneRef,
      mediaKey: src.url,
    } as never);
    useBridgeLoad({
      bridgeRef,
      inRoomRef: sync.inRoomRef,
      isHostRef: sync.isHostRef,
      bridgeReady: true,
      bridgeKey: "html5",
      src,
      transcodedUrl: null,
      season: 1,
      episode: src.episode.episode,
      authKey: null,
    } as never);
    return null;
  }
  const root = createRoot(dom.window.document.getElementById("app")!);
  root.render(react.createElement(Player));
  try {
    await wait(100);
    await bridge.play();
    await wait(100);
    assert.deepEqual([running, site.starts], [true, 1]);
    if (firstEpisode === "ended") {
      running = false;
      over = true;
      tell("pause");
      tell("ended");
    } else if (firstEpisode === "paused") bridge.pause();
    await wait(100);
    next();
    setTimeout(() => say({ started: false }), 200);
    await wait(1200);
    assert.equal(site.asked.at(-1), "https://films.test/2.mp4");
    await job({
      wait,
      startRoom: () => lobby.startHost(),
      playing: (positionSeconds) => {
        const at = Date.now();
        const syncState = {
          mediaId: "tt5",
          episode: { season: 1, episode: 2 },
          positionSeconds,
          playing: true,
          buffering: false,
          speed: 1,
          updatedBy: "host",
          updatedAt: at,
          sampledAt: at,
        };
        say({ started: true, syncState });
        hear(syncState);
      },
    });
  } finally {
    root.unmount();
    bridge.destroy();
  }
}

for (const before of ["running", "ended", "paused"] as const) {
  test(`Watch Together, host: the next episode waits for the room (the last one ${before})`, () =>
    room("host", before, async ({ startRoom, wait }) => {
      assert.deepEqual([running, site.starts], [false, 1], "not even for a moment");
      startRoom();
      await wait(4000);
      assert.deepEqual([running, site.starts], [true, 2], "it starts with the room");
    }));

  test(`Watch Together, guest: the next episode waits for the host (the last one ${before})`, () =>
    room("guest", before, async ({ playing, wait }) => {
      assert.deepEqual([running, site.starts], [false, 1], "not even for a moment");
      playing(30);
      await wait(800);
      assert.deepEqual([running, site.starts], [true, 2], "it starts with the host");
    }));
}

test("Pier Server: a film the server could not open at first plays at the second try", async () => {
  let calls = 0;
  const page = dom.window as unknown as Record<string, unknown>;
  page.__HARBOR_SERVER__ = { page: "p", version: "1", ffmpeg: true };
  page.fetch = async (path: string) => {
    if (path !== "/api/media") return Response.json({});
    calls += 1;
    return calls === 1
      ? Response.json({ error: "The site did not answer." }, { status: 502 })
      : Response.json({ id: "m1", kind: "file", src: "/media/m1/file" });
  };
  try {
    await watch(film, () => false, async ({ snap, until }) => {
      await until(() => site.starts > 0);
      assert.deepEqual([calls, site.asked, snap().status], [2, ["/media/m1/file"], "playing"]);
    });
  } finally {
    delete page.__HARBOR_SERVER__;
    await wait(20);
  }
});

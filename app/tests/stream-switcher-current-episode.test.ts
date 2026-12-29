import assert from "node:assert/strict";
import test from "node:test";
import { emptySnapshot } from "../src/lib/player/bridge.ts";
import { hookHarness } from "./helpers/hook-harness.ts";
import * as sourceOrigin from "../src/lib/streams/source-origin.ts";
import * as ownTune from "../src/lib/own-channels/tune.ts";

function switcherHarness() {
  const resolved: any[] = [];
  const saved: any[][] = [];
  const resumeReads: any[][] = [];
  const loads: any[] = [];
  const calls: string[] = [];
  const position = { now: 0 };
  const bridge = {
    load: async (args: any) => {
      loads.push(args);
    },
    play: async () => {
      calls.push("play");
    },
    pause: () => {
      calls.push("pause");
    },
  };
  const debrids: any[] = [];
  const harness = hookHarness(
    "src/views/player/hooks/use-stream-switcher.ts",
    "useStreamSwitcher",
    {
      "@/lib/player/playback-clock": {
        getPlaybackPosition: () => position.now,
        usePlaybackFlag: () => false,
      },
      "@/lib/own-channels/tune": ownTune,
      "@/lib/player/live-src": { isLivePlaybackSrc: () => false },
      "@/lib/picker-cache": { pinPickerCache() {}, unpinPickerCache() {} },
      "@/lib/resume": {
        readResumeMs: (...args: any[]) => {
          resumeReads.push(args);
          return 0;
        },
      },
      "@/lib/dead-streams": { SHORT_PLAYBACK_SEC: 180 },
      "@/lib/playback-history": {
        savePlayback: (...args: any[]) => saved.push(args),
      },
      "@/lib/streams/resolve": {
        resolveStream: async (...args: any[]) => {
          resolved.push(args[5]);
          return { ok: true, via: "debrid", data: { url: "https://cdn.test/next.mkv" } };
        },
      },
      "@/lib/child-open": {
        childIsOpen: () => false,
        useChildOpen: () => false,
        useOnSomebodyElse() {},
      },
      "@/lib/streams/for-adults": { isAdultSource: () => false },
      "@/lib/debrid/stop-flow": { offerAfterFailure: async () => null },
      "@/lib/torrent/direct-gate": { videoKey: () => "fixture" },
      "@/lib/stream-proxy": {
        registerStreamProxy: async () => ({ url: "", sessionId: "" }),
        unregisterStreamProxy: async () => {},
      },
      "@/lib/streams/source-origin": sourceOrigin,
      "@/lib/player/startup-profile": { playbackStartupProfile: () => undefined },
      "@/lib/streams/playback-redirect": {
        resolvePlaybackRedirect: async ({ url }: { url: string }) => url,
      },
    },
    { window: { setTimeout: () => 0, clearTimeout() {} } },
  );
  const params = (season: number, episode: number) => ({
    bridgeRef: { current: bridge },
    src: {
      url: `https://media.test/s${season}e${episode}.mkv`,
      meta: { id: "tt100", type: "series", name: "Show" },
      episode: { season, episode },
      subtitles: [],
    },
    snap: { ...emptySnapshot, status: "playing" },
    debrids,
  });
  return { harness, params, resolved, saved, resumeReads, loads, calls, position };
}

test("a stream switch after an in-place episode change resolves and saves the current episode", async () => {
  const h = switcherHarness();
  h.harness.render(h.params(1, 1));
  const api = h.harness.render(h.params(1, 2));
  await api.onSwitchStream({ addonId: "addon", infoHash: "abc", title: "Show S01E02" });
  assert.equal(h.loads.length, 1);
  assert.deepEqual(h.resolved.at(-1), { season: 1, episode: 2 });
  assert.deepEqual(h.resumeReads.at(-1)?.slice(1), [1, 2]);
  assert.deepEqual(h.saved.at(-1)?.slice(2), [1, 2]);
});

test("another source during a cast goes to the TV and stays silent here", async () => {
  const { harness, params, loads, calls } = switcherHarness();
  const told: any[] = [];
  const castHandoffRef = {
    current: { begin: () => true, ready: (sec: number) => told.push(sec), drop() {} },
  };
  const { onSwitchStream } = harness.render({ ...params(1, 1), castHandoffRef });
  await onSwitchStream({ url: "https://cdn.test/other.mkv", title: "Other" });
  assert.equal(loads[0].startPaused, true);
  assert.deepEqual(calls, ["pause"]);
  assert.deepEqual(told, [0]);
});

test("a change that is called off before it loads leaves what plays alone", async () => {
  const h = switcherHarness();
  const api = h.harness.render(h.params(1, 1));
  const going = api.onSwitchStream({ addonId: "addon", infoHash: "other" });
  api.cancelSwitch({ addonId: "addon", infoHash: "playing" });
  await going;
  assert.equal(h.loads.length, 0);
  assert.equal(h.saved.length, 0);
});

test("one that is called off while it loads brings back what played", async () => {
  const h = switcherHarness();
  const params = h.params(1, 1);
  let loaded = () => {};
  const load = params.bridgeRef.current.load;
  params.bridgeRef.current.load = async (args: any) => {
    await load(args);
    if (h.loads.length === 1) await new Promise<void>((done) => (loaded = done));
  };
  const api = h.harness.render(params);
  h.position.now = 300;
  const going = api.onSwitchStream({ addonId: "addon", infoHash: "other" });
  while (h.loads.length === 0) await new Promise((done) => setImmediate(done));
  h.position.now = 0;
  api.cancelSwitch({ addonId: "addon", infoHash: "playing" });
  loaded();
  await going;
  for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done));
  assert.deepEqual(h.loads.map((l) => l.startAtSec), [300, 300], "from the same second");
  assert.deepEqual(h.saved.map((s) => s[1].infoHash), ["playing"]);
  assert.equal(h.harness.render(params).liveStreamRef.infoHash, "playing");
});

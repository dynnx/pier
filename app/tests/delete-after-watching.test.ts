import assert from "node:assert/strict";
import test from "node:test";
import { hookHarness } from "./helpers/hook-harness.ts";

// "Delete after I finish watching" only ever cleared torrents: a film saved in Downloads stayed.
const loose: any = new Proxy(function () {}, {
  apply: () => loose,
  get: (_, key) =>
    key === Symbol.toPrimitive
      ? () => 0
      : key === Symbol.iterator
        ? [][Symbol.iterator].bind([])
        : key === "then"
          ? undefined
          : loose,
});
const film = (name: string) =>
  ({
    url: `/downloads/${name}.mkv`,
    title: name,
    meta: { id: name, type: "movie", name },
  }) as any;

function player(
  settings: object = { deleteWatchedDownloads: true, deleteWatchedAgreed: true },
  casting = false,
) {
  const removed: string[] = [];
  const own: Record<string, any> = {
    "@/lib/download/watched-copy": {
      notePlaying: () => {},
      finishedWatching: (url: string, agreed: boolean) =>
        void removed.push(agreed ? url : `ask ${url}`),
    },
    "@/lib/torrent/local-engine": {
      ...Object.fromEntries(
        ["claimTorrentPlaybackHandoff", "confirmTorrentUsage", "releaseTorrentUsage"].map((n) => [
          n,
          () => null,
        ]),
      ),
      retainTorrentUsage: () => {},
      localEngineStreamRef: () => null,
    },
    "@/lib/watched-threshold": { isAnimePlayback: () => false, watchedThreshold: () => 90 },
    "@/lib/download/can-save": { canSaveVideos: () => false },
    "@/lib/own-channels/tune": {
      leavesNoTrace: (src: any) => !!src.ownChannel,
      unrecorded: (src: any) => src,
    },
  };
  const mocks = new Proxy(own, { has: () => true, get: (t, name: string) => t[name] ?? loose });
  const h = hookHarness("src/views/player/hooks/use-player-media.ts", "usePlayerMedia", mocks, {
    window: loose,
    document: loose,
  });
  const castActiveRef = { current: casting };
  return {
    removed,
    at(name: string, positionSec: number, durationSec = 1000, src = film(name)) {
      h.render({
        src: (this.srcs[name] ??= src),
        snap: { positionSec, durationSec, firstFrameReady: true, subtitleTracks: [] },
        engine: "html5",
        settings,
        bridgeRef: { current: null },
        videoMountRef: { current: null },
        toggleFullscreen: loose,
        returnToPlayer: loose,
        onEnterSync: loose,
        castActiveRef,
      });
    },
    srcs: {} as Record<string, any>,
    close: () => h.unmount(),
  };
}

test("a saved film that was watched to its end is deleted when the player closes", () => {
  const p = player();
  p.at("a", 10);
  p.at("a", 950);
  assert.deepEqual(p.removed, [], "never while it still plays");
  p.close();
  assert.deepEqual(p.removed, ["/downloads/a.mkv"]);
});

test("the player says when the switch was on before it worked", () => {
  const p = player({ deleteWatchedDownloads: true, deleteWatchedAgreed: false });
  p.at("a", 10);
  p.at("a", 950);
  p.close();
  assert.deepEqual(p.removed, ["ask /downloads/a.mkv"]);
});

test("a film left early, the switch turned off, or a cast deletes nothing", () => {
  const early = player();
  early.at("a", 10);
  early.at("a", 500);
  early.close();
  const off = player({ deleteWatchedDownloads: false });
  off.at("a", 10);
  off.at("a", 950);
  off.close();
  const cast = player({ deleteWatchedDownloads: true }, true);
  cast.at("a", 10);
  cast.at("a", 950);
  cast.close();
  assert.deepEqual([early.removed, off.removed, cast.removed], [[], [], []]);
});

test("the end of one episode never counts for the next", () => {
  const p = player();
  p.at("a", 10);
  p.at("a", 950);
  p.at("b", 950);
  p.at("b", 5);
  p.close();
  assert.deepEqual(p.removed, ["/downloads/a.mkv"]);
});

test("what a channel of the person's own showed is kept, also when something else plays after it", () => {
  const p = player();
  const onChannel = { ...film("a"), ownChannel: { channel: "one" } };
  p.at("a", 10, 1000, onChannel);
  p.at("a", 950);
  p.at("b", 10);
  assert.deepEqual(p.removed, []);
});

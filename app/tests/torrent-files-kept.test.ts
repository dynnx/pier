import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

const calls: [string, any][] = [];
Object.assign(globalThis, {
  window: Object.assign(globalThis, {
    __TAURI_INTERNALS__: {
      transformCallback: () => 0,
      invoke: async (command: string, args: unknown) => {
        calls.push([command, args]);
        if (command === "torrent_engine_status") return { ready: true };
        if (command === "torrent_engine_list")
          return [PLAYED, HOVERED].map((infoHash) => ({ infoHash, paused: true }));
        return null;
      },
    },
  }),
});
const PLAYED = "a".repeat(40);
const HOVERED = "b".repeat(40);
const engine = await import("../src/lib/torrent/local-engine.ts");
const settled = () => new Promise((done) => setTimeout(done, 20));
const removals = () =>
  calls
    .filter(([command]) => command === "torrent_engine_remove")
    .map(([, args]) => [args.infoHash[0], args.deleteFiles]);
/** A film is watched and closed; its files stay for going on later. */
async function watched() {
  localStorage.clear();
  engine.retainTorrentUsage(PLAYED, "player:1");
  engine.confirmTorrentUsage(PLAYED);
  engine.releaseTorrentUsage(PLAYED, "player:1", { delayMs: 1 });
  await settled();
  calls.length = 0;
}

test("resting the pointer on a film that was watched does not delete its files", async () => {
  await watched();
  engine.scheduleAbandonedTorrentRemoval(PLAYED, 1);
  engine.scheduleAbandonedTorrentRemoval(HOVERED, 1);
  await settled();
  assert.deepEqual(removals(), [
    ["a", false],
    ["b", true],
  ]);
});

test("nor does the clean-up at the next start of the app", async () => {
  await watched();
  engine.registerPrewarmTorrent(PLAYED);
  engine.registerPrewarmTorrent(HOVERED);
  await engine.reconcilePrewarmTorrents(0);
  assert.deepEqual(removals(), [
    ["a", false],
    ["b", true],
  ]);
});

test("files that were deleted are no longer spared", async () => {
  await watched();
  await engine.torrentEngineRemove(PLAYED, true);
  calls.length = 0;
  engine.scheduleAbandonedTorrentRemoval(PLAYED, 1);
  await settled();
  assert.deepEqual(removals(), [["a", true]]);
});

test("the engine is told which torrents a paused download or film still needs", async () => {
  localStorage.clear();
  calls.length = 0;
  const kept = () =>
    calls.filter(([command]) => command === "torrent_engine_keep").map(([, a]) => a.infoHashes);
  engine.retainTorrentUsage(PLAYED, "download:1");
  engine.pauseTorrentUsage(PLAYED, "download:1");
  assert.deepEqual(kept(), [[PLAYED]]);
  engine.releaseTorrentUsage(PLAYED, "download:1", { removeWhenUnused: false });
  assert.deepEqual(kept().at(-1), []);
});

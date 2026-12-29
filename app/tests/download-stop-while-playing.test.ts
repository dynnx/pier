import assert from "node:assert/strict";
import test from "node:test";

// Stopping a download paused the whole torrent, also when the film on screen came from it.
const calls: string[] = [];
const kept = new Map<string, string>();
const running = new Map<string, { channel: any; settle: () => void }>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, String(value)),
    removeItem: (key: string) => void kept.delete(key),
  },
});
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), {
    setTimeout,
    clearTimeout,
    __TAURI_INTERNALS__: {
      transformCallback: () => 1,
      invoke: (command: string, args: any) => {
        if (command.startsWith("torrent_engine")) calls.push(command);
        if (command === "harbor_download_dir") return Promise.resolve("/downloads");
        if (command === "plugin:fs|exists") return Promise.resolve(false);
        if (command === "download_start")
          return new Promise<void>((settle) =>
            running.set(String(args.id), { channel: args.onEvent, settle }),
          );
        if (command === "download_cancel") end(String(args.id), { kind: "canceled", received: 0 });
        return Promise.resolve(null);
      },
    },
  }),
});
function end(id: string, event: object = { kind: "done", received: 10 }) {
  const one = running.get(id);
  running.delete(id);
  one?.channel.onmessage(event);
  one?.settle();
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
const pauses = () => calls.filter((command) => command === "torrent_engine_pause").length;

const store = await import("../src/lib/download/downloads-store");
const engine = await import("../src/lib/torrent/local-engine");

const start = (hash: string, episode = 1) =>
  store.enqueueDownload({
    meta: { id: "tt1", name: "Show", type: "series" } as never,
    episode: { season: 1, episode } as never,
    url: `http://127.0.0.1:4000/stream/${hash}/${episode}`,
  });

for (const how of ["cancel", "pause", "finish"] as const)
  test(`${how}: the film from the same torrent plays on`, async () => {
    const hash = { cancel: "a", pause: "b", finish: "c" }[how].repeat(40);
    engine.retainTorrentUsage(hash, "player:1");
    const id = await start(hash);
    calls.length = 0;
    if (how === "cancel") store.cancelDownload(id);
    if (how === "pause") store.pauseDownload(id);
    if (how === "finish") end(id);
    await settled();
    assert.equal(pauses(), 0);
  });

test("with nothing playing, the torrent is paused as before", async () => {
  const id = await start("d".repeat(40));
  calls.length = 0;
  store.cancelDownload(id);
  await settled();
  assert.ok(pauses() > 0);
});

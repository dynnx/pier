import assert from "node:assert/strict";
import test from "node:test";

// Every download here is started, stopped and saved by the store's own code.
const kept = new Map<string, string>();
const files = new Set<string>();
const running = new Map<string, { path: string; channel: any; settle: () => void }>();
/** Files another program holds open, which Windows then won't delete. */
const held = new Set<string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, String(value)),
    removeItem: (key: string) => void kept.delete(key),
  },
  window: Object.assign(new EventTarget(), {
    setTimeout,
    clearTimeout,
    __TAURI_INTERNALS__: {
      transformCallback: () => 1,
      invoke: async (command: string, args: any) => {
        if (command === "harbor_download_dir") return "/downloads";
        if (command === "plugin:fs|exists") return files.has(args.path);
        if (command === "download_file_info")
          return { exists: files.has(args.path), isFile: true, canonicalPath: args.path };
        if (command === "download_delete_file") {
          if (args.protectedPaths.includes(args.path)) throw new Error("protected");
          if (held.has(args.path)) throw new Error("in use");
          files.delete(args.path);
        }
        if (command === "download_start")
          return new Promise<void>((settle) =>
            running.set(String(args.id), {
              path: args.dest ?? args.path,
              channel: args.onEvent,
              settle,
            }),
          );
        if (command === "download_cancel") end(String(args.id), { kind: "canceled", received: 0 });
        return null;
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
const settled = () => new Promise((resolve) => setTimeout(resolve, 10));
const store = await import("../src/lib/download/downloads-store");
const { removeWatchedCopy, notePlaying } = await import("../src/lib/download/watched-copy").catch(
  () => ({ removeWatchedCopy: async () => {}, notePlaying: () => {} }) as any,
);

const PATH = "/downloads/Film.mkv";
const start = (id = "tt1", destinationPath: string | undefined = PATH, episode?: number) =>
  store.enqueueDownload({
    meta: { id, name: "Film", type: episode ? "series" : "movie" } as never,
    episode: (episode ? { season: 1, episode } : undefined) as never,
    url: `https://films.example/${id}.mkv`,
    destinationPath,
  });
const finish = async (id: string) => {
  files.add(store.downloadsSnapshot().find((d) => d.id === id)!.path);
  end(id);
  await settled();
};
const rows = () => store.downloadsSnapshot().map((d) => [d.id, d.status]);
test.beforeEach(async () => {
  for (const id of [...running.keys()]) end(id, { kind: "canceled", received: 0 });
  await settled();
  for (const d of store.downloadsSnapshot()) await store.removeDownload(d.id).catch(() => {});
  files.clear();
});

test("a film saved again under the name of a stopped try can be deleted", async () => {
  const first = await start();
  store.cancelDownload(first);
  await settled();
  const second = await start();
  await finish(second);
  assert.deepEqual(rows(), [[second, "done"]]);
  await store.removeDownload(second);
  assert.equal(files.has(PATH), false);
  assert.deepEqual(rows(), []);
});

test("clearing away a stopped try never touches the film saved under the same name", async () => {
  // Older versions could leave two rows with one name behind.
  const first = await start("tt1", "/downloads/Old.mkv");
  store.cancelDownload(first);
  await settled();
  const second = await start();
  await finish(second);
  const old = store.downloadsSnapshot().find((d) => d.id === first)!;
  old.path = PATH;
  await store.removeDownload(first);
  assert.equal(files.has(PATH), true);
  assert.deepEqual(rows(), [[second, "done"]]);
});

test("a download that still runs keeps its name", async () => {
  const first = await start();
  await assert.rejects(start("tt2"), /shared with another download/);
  assert.deepEqual(rows(), [[first, "downloading"]]);
});

test("a film that is saved counts as saved, whatever was tried before or after", async () => {
  const failed = await start("tt3", "/downloads/A.mkv");
  store.cancelDownload(failed);
  await settled();
  const good = await start("tt3", "/downloads/B.mkv");
  assert.equal(store.activeDownloadFor("tt3")?.id, good);
  await finish(good);
  assert.equal(store.activeDownloadFor("tt3")?.id, good);
  const again = await start("tt3", "/downloads/C.mkv");
  assert.equal(store.activeDownloadFor("tt3")?.id, again);
  store.cancelDownload(again);
  await settled();
  assert.equal(store.activeDownloadFor("tt3")?.id, good);
  assert.equal(store.activeDownloadFor("tt3", 1, 2), null);
});

test("the copy that was watched is deleted, a film open again and other files are not", async () => {
  const id = await start();
  await finish(id);
  await removeWatchedCopy("/films/own.mkv", [1]);
  assert.equal(files.has(PATH), true);
  notePlaying(PATH);
  await removeWatchedCopy(PATH, [1]);
  assert.equal(files.has(PATH), true);
  notePlaying(null);
  await removeWatchedCopy(PATH, [1]);
  assert.equal(files.has(PATH), false);
  assert.deepEqual(rows(), []);
});

test("the good film stays when a second try under its name stops and is deleted", async () => {
  const good = await start();
  await finish(good);
  const second = await start("tt1b");
  assert.deepEqual(rows(), [
    [second, "downloading"],
    [good, "done"],
  ]);
  files.add(`${PATH}.part`);
  store.cancelDownload(second);
  await settled();
  await store.removeDownload(second);
  assert.deepEqual([...files], [PATH]);
  assert.deepEqual(rows(), [[good, "done"]]);
});

test("the row of a finished film goes once another one has taken its place", async () => {
  await finish(await start());
  const second = await start("tt2");
  await finish(second);
  assert.deepEqual(rows(), [[second, "done"]]);
});

test("the pieces of another film are cleared away, those of the same one are used again", async () => {
  const part = `${PATH}.part`;
  const stop = async (id: string) => {
    files.add(part);
    store.cancelDownload(id);
    await settled();
  };
  await stop(await start());
  const same = await start();
  assert.equal(files.has(part), true);
  await stop(same);
  await start("tt2");
  assert.equal(files.has(part), false);
});

test("a try whose pieces can't be cleared yet stays in the list, and its name is free later", async () => {
  const part = `${PATH}.part`;
  const tried = await start();
  files.add(part);
  store.cancelDownload(tried);
  await settled();
  held.add(part);
  await assert.rejects(start("tt2"), /in use/);
  assert.deepEqual(rows(), [[tried, "canceled"]]);
  held.clear();
  const next = await start("tt2");
  assert.equal(files.has(part), false);
  assert.deepEqual(rows(), [[next, "downloading"]]);
});

test("a part that Pier didn't begin is neither deleted nor added to", async () => {
  const part = `${PATH}.part`;
  files.add(part);
  await assert.rejects(start(), /shared with another download/);
  const byItself = () =>
    store.enqueueDownload({
      meta: { id: "tt5", name: "Film", type: "movie" } as never,
      url: "https://films.example/tt5.mkv",
    });
  const id = await byItself();
  const { path } = store.downloadsSnapshot().find((d) => d.id === id)!;
  await finish(id);
  files.add(`${path}.part`);
  files.delete(path);
  await store.removeDownload(id);
  const again = await byItself();
  assert.notEqual(store.downloadsSnapshot().find((d) => d.id === again)!.path, path);
  assert.deepEqual([...files], [part, `${path}.part`]);
});

import assert from "node:assert/strict";
import test from "node:test";

// The switch was on in 1.6.0 and did nothing: before it deletes for the first time, Pier asks.
const kept = new Map<string, string>();
const files = new Set<string>();
const running = new Map<string, { path: string; channel: any; settle: () => void }>();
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
const settled = () => new Promise((resolve) => setTimeout(resolve, 15));
const store = await import("../src/lib/download/downloads-store");
const { finishedWatching, notePlaying } = await import("../src/lib/download/watched-copy");
const { chooseAction, getConfirmActionState, resolveConfirmAction } =
  await import("../src/lib/confirm-action");
const { DEFAULT, STORAGE_KEY } = await import("../src/lib/settings/defaults");
const { loadStoredSettings } = await import("../src/lib/settings/load");

/** The settings as 1.6.0 saves them: all of its own, so without the one that is new. */
const { deleteWatchedAgreed: _new, ...before } = DEFAULT;
const WAIT = [5, 5, 5];
let settings = loadStoredSettings();
const start = (change: object) => {
  kept.set(STORAGE_KEY, JSON.stringify({ ...before, ...change }));
  settings = loadStoredSettings();
};
const update = (change: object) => {
  settings = { ...settings, ...change };
  kept.set(STORAGE_KEY, JSON.stringify(settings));
  settings = loadStoredSettings();
};
const save = async (name: string) => {
  const path = `/downloads/${name}.mkv`;
  const id = await store.enqueueDownload({
    meta: { id: name, name, type: "movie" } as never,
    url: `https://films.example/${name}.mkv`,
    destinationPath: path,
  });
  files.add(path);
  end(id, { kind: "done", received: 1.5 * 1024 ** 3 });
  await settled();
  return path;
};
/** What the player says when a film that was seen to its end closes. */
const watch = async (path: string, next: string | null = null) => {
  notePlaying(path);
  notePlaying(null);
  if (settings.deleteWatchedDownloads)
    finishedWatching(path, settings.deleteWatchedAgreed, update, WAIT);
  if (next) notePlaying(next);
  await settled();
  await settled();
};
const question = () => getConfirmActionState();
const answer = async (yes: boolean | null) => {
  resolveConfirmAction(yes);
  await settled();
  await settled();
};
test.beforeEach(async () => {
  notePlaying(null);
  if (question().open) await answer(false);
  for (const d of store.downloadsSnapshot()) await store.removeDownload(d.id).catch(() => {});
  files.clear();
  start({ deleteWatchedDownloads: true });
});

test("a switch that was on before asks first and deletes nothing until the answer", async () => {
  const film = await save("A");
  const other = await save("Unseen");
  await watch(film);
  assert.equal(question().open, true);
  assert.equal(question().title, "Delete downloads you've finished watching?");
  assert.match(question().message, /switched on before[^]*\nFinished: 1 \(1\.5 GB\)/);
  assert.deepEqual(
    [question().confirmLabel, question().refuseLabel],
    ["Delete finished ones", "Keep them"],
  );
  assert.equal(files.has(film), true);
  await answer(true);
  assert.deepEqual([...files], [other]);
  // Once: the next one goes by itself.
  const next = await save("B");
  await watch(next);
  assert.equal(question().open, false);
  assert.deepEqual([...files], [other]);
});

test("Keep them switches it off and deletes nothing, now or later", async () => {
  const film = await save("A");
  await watch(film);
  await answer(false);
  assert.equal(settings.deleteWatchedDownloads, false);
  await watch(film);
  assert.equal(question().open, false);
  assert.equal(files.has(film), true);
  // Switched on again by hand, as the switch in Settings does it.
  update({ deleteWatchedDownloads: true, deleteWatchedAgreed: true });
  await watch(film);
  assert.equal(question().open, false);
  assert.equal(files.has(film), false);
});

test("closing the question deletes nothing, and the next finished film asks again", async () => {
  const film = await save("A");
  await watch(film);
  await answer(null);
  assert.deepEqual([settings.deleteWatchedDownloads, files.has(film)], [true, true]);
  notePlaying("/downloads/unfinished.mkv");
  notePlaying(null);
  await settled();
  assert.equal(question().open, false);
  const second = await save("B");
  await watch(second);
  assert.match(question().message, /Finished: 2 \(3\.0 GB\)/);
  await answer(true);
  assert.deepEqual([...files], []);
});

test("the question never lies over the next episode, and a film of one's own is left alone", async () => {
  const film = await save("A");
  await watch(film, "/downloads/next.mkv");
  assert.equal(question().open, false);
  files.add("/films/own.mkv");
  await watch("/films/own.mkv");
  await new Promise((done) => setTimeout(done, 2200));
  assert.match(question().message, /Finished: 1 /);
  await answer(true);
  assert.deepEqual([...files], ["/films/own.mkv"]);
});

test("a film saved under the name of a finished one is not deleted with its yes", async () => {
  const film = await save("A");
  await watch(film);
  await answer(null);
  assert.equal(await save("A"), film);
  notePlaying(null);
  await watch(await save("B"));
  assert.match(question().message, /Finished: 1 /);
  await answer(true);
  assert.deepEqual([...files], [film]);
});

test("another question on the screen is answered first", async () => {
  const film = await save("A");
  const other = chooseAction({ title: "Other", message: "", confirmLabel: "Yes" });
  await watch(film);
  assert.equal(question().title, "Other");
  await answer(true);
  assert.equal(await other, true);
  assert.equal(question().title, "Delete downloads you've finished watching?");
  await answer(false);
});

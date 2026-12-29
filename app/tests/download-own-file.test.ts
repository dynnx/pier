import assert from "node:assert/strict";
import test from "node:test";

// Pier deletes only a file it finished itself, or its own part of one (BUG 586). Every download here
// is started, stopped and saved by the store's own code.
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
const settled = () => new Promise((resolve) => setTimeout(resolve, 10));
const store = await import("../src/lib/download/downloads-store");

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

test("a file of one's own is not deleted with a try that was to replace it", async () => {
  files.add(PATH);
  const id = await start();
  store.cancelDownload(id);
  await settled();
  await store.removeDownload(id);
  assert.equal(files.has(PATH), true);
  assert.deepEqual(rows(), []);
});

test("a stopped try takes its own part along, a finished film its file", async () => {
  const id = await start();
  files.add(`${PATH}.part`);
  store.cancelDownload(id);
  await settled();
  await store.removeDownload(id);
  assert.deepEqual([...files], []);
  const good = await start();
  await finish(good);
  await store.removeDownload(good);
  assert.deepEqual([...files], []);
});

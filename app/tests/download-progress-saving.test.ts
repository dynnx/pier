import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

type Progress = { receivedBytes: number; totalBytes: number; ratio: number };

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** The real download list, or the one of Music, around a fake disk and a fake transfer. */
function harness(path: string, storageKey: string) {
  const writes: string[] = [];
  const save = (key: string, value: string) => void (key === storageKey && writes.push(value));
  let progress: (p: Progress) => void = () => {};
  let finish = () => {};
  const closing: (() => void)[] = [];
  const mocks: Record<string, unknown> = {
    "@tauri-apps/api/core": {
      invoke: async (command: string) =>
        command === "music_resolve_stream" ? { url: "https://fixture.invalid/a" } : "/downloads",
    },
    "@tauri-apps/api/path": {
      join: async (...parts: string[]) => parts.join("/"),
      appDataDir: async () => "/data",
    },
    "@tauri-apps/plugin-fs": { exists: async () => false, mkdir: async () => {} },
    "@/lib/platform": { isAndroidTv: () => false, isWindowsDesktop: () => false },
    "@/lib/server/saved": { savesOnServer: () => false, isSavedUrl: () => false },
    "@/lib/torrent/stremio-stream": { torrentHashInUrl: () => null },
    "@/lib/torrent/local-engine": { localEngineStreamRef: () => null },
    "./filename": { buildDefaultFilename: () => "a.mkv" },
    "@/lib/download/filename": { avoidReservedName: (name: string) => name },
    "./at-once": { atOnce: () => 0, onAtOnceChange: () => () => {} },
    "./tv-queue": { nextInQueue: () => null },
    "./source-consent": {
      musicSourceAllowed: () => true,
      musicPlaybackSourceAllowed: () => true,
    },
    "./preferences": { readMusicPreference: () => null, writeMusicPreference: save },
  };
  const video = {
    startDownload: (_id: string, _url: string, _path: string, report: typeof progress) => {
      progress = report;
      return { promise: new Promise<void>((resolve) => (finish = resolve)), abort() {} };
    },
  };
  mocks["./video-download"] = mocks["@/lib/download/video-download"] = video;
  const load = (file: string): any => {
    const source = new URL(`../src/lib/${file}`, import.meta.url);
    if (!existsSync(source)) return {};
    const code = ts.transpileModule(readFileSync(source, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const module = { exports: {} };
    new Function("require", "module", "exports", "localStorage", "window", code)(
      (id: string) =>
        id.endsWith("/save-later") ? load("download/save-later.ts") : (mocks[id] ?? {}),
      module,
      module.exports,
      { getItem: () => null, setItem: save },
      { addEventListener: (_: string, fn: () => void) => closing.push(fn) },
    );
    return module.exports;
  };
  const step = (n: number) => progress({ receivedBytes: n, totalBytes: 1000, ratio: n / 1000 });
  return {
    api: load(path),
    writes,
    step,
    finish: () => finish(),
    close: () => closing.forEach((fn) => fn()),
    /** Twenty seconds of progress at four a second. */
    run: (t: { mock: { timers: { tick: (ms: number) => void } } }) => {
      for (let n = 1; n <= 80; n++) {
        step(n);
        t.mock.timers.tick(250);
      }
    },
  };
}

test("progress of a download is not written to disk four times a second", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = harness("download/downloads-store.ts", "harbor.downloads.v1");
  const id = await app.api.enqueueDownload({
    meta: { id: "tt1234567", type: "movie", name: "Tideline" },
    url: "https://fixture.invalid/a.mkv",
  });
  const before = app.writes.length;
  app.run(t);
  assert.equal(app.api.downloadById(id).receivedBytes, 80, "the screen has every step");
  assert.ok(app.writes.length - before <= 4, `${app.writes.length - before} writes`);

  app.step(500);
  app.close();
  assert.equal(JSON.parse(app.writes.at(-1)!)[0].receivedBytes, 500, "closing Pier saves the rest");

  app.finish();
  await settle();
  assert.equal(JSON.parse(app.writes.at(-1)!)[0].status, "done", "finished is saved at once");
});

test("progress of a song is not written to disk four times a second either", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = harness("music/downloads.ts", "harbor.music.downloads.v1");
  const track = { id: "one", connectorId: "youtube_music", title: "One", artist: "A" };
  const job = app.api.downloadMusic(track);
  await settle();
  const before = app.writes.length;
  app.run(t);
  assert.ok(app.writes.length - before <= 4, `${app.writes.length - before} writes`);
  app.finish();
  await job;
  assert.equal(JSON.parse(app.writes.at(-1)!)[0].status, "done");
});

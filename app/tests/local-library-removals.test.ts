import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import type { LocalEntry } from "../src/lib/local-library.ts";

function load(path: string, mocks: Record<string, unknown>, storage: unknown) {
  const output = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} as any };
  new Function("require", "module", "exports", "localStorage", output)(
    (name: string) => {
      assert.ok(name in mocks, `unexpected import ${name}`);
      return mocks[name];
    },
    module,
    module.exports,
    storage,
  );
  return module.exports;
}

function entry(path: string, folder = "/movies"): LocalEntry {
  return {
    id: path,
    path,
    filename: path.split("/").pop()!,
    title: path,
    type: "movie",
    year: null,
    folder,
    addedAt: 1,
  };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function harness() {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  let persisted: LocalEntry[] = [];
  const createLibrary = () => {
    const removals = load(
      "src/lib/local-library/removals.ts",
      {
        "@/lib/durable-store": {
          durableSetItem: (key: string, value: string) => storage.setItem(key, value),
          syncDurableStore: () => {},
        },
      },
      storage,
    );
    const library = load(
      "src/lib/local-library.ts",
      {
        react: {},
        "@/lib/episode-span": { parseEpisodeSpan: () => null },
        "@/lib/local-library/removals": removals,
        "@/lib/local-library/storage": {
          loadLocalLibraryStore: async () => persisted,
          saveLocalLibraryStore: async (entries: LocalEntry[]) => {
            persisted = entries;
            return true;
          },
        },
      },
      storage,
    );
    return { library, removals };
  };
  return { ...createLibrary(), createLibrary, storage };
}

test("removed files stay excluded after new files arrive and after restart", async () => {
  const h = harness();
  await h.library.localLibraryReady();
  const removed = entry("/movies/removed.mkv");
  const kept = entry("/movies/kept.mkv");
  const added = entry("/movies/new.mkv");
  h.library.addLocalEntries([removed, kept]);
  h.library.removeLocalEntry(removed.id);
  assert.equal(h.library.addLocalEntries([removed, kept, added]), 2);
  assert.deepEqual(
    h.library.readLocalLibrary().map((e: LocalEntry) => e.path),
    [kept.path, added.path],
  );
  await settle();
  const restarted = h.createLibrary().library;
  await restarted.localLibraryReady();
  restarted.addLocalEntries([removed]);
  assert.deepEqual(
    restarted.readLocalLibrary().map((e: LocalEntry) => e.path),
    [kept.path, added.path],
  );
});

test("explicit import restores only its files and folder removal blocks overlapping scans", async () => {
  const h = harness();
  await h.library.localLibraryReady();
  const a = entry("/movies/a.mkv"),
    b = entry("/elsewhere/b.mkv", "/elsewhere");
  h.library.addLocalEntries([a, b]);
  h.library.removeLocalFolder("/movies");
  h.library.removeLocalEntry(b.id);
  assert.equal(h.library.addLocalEntries([{ ...a, folder: "/" }, b]), 0);
  assert.equal(h.library.addLocalEntries([a], true), 1);
  assert.equal(h.library.addLocalEntries([b]), 0);
  assert.deepEqual(
    h.library.readLocalLibrary().map((e: LocalEntry) => e.path),
    [a.path],
  );
});

test("durable removals hide an old IndexedDB snapshot if shutdown interrupted its write", async () => {
  const h = harness();
  await h.library.localLibraryReady();
  const a = entry("/movies/a.mkv");
  h.library.addLocalEntries([a]);
  await settle();
  h.removals.rememberLocalRemovals([a.path]);
  const restarted = h.createLibrary().library;
  await restarted.localLibraryReady();
  assert.deepEqual(restarted.readLocalLibrary(), []);
});

test("Windows aliases match removals without hiding distinct Unix files", async () => {
  const h = harness();
  await h.library.localLibraryReady();
  const win = entry("D:\\Movies\\A.mkv"),
    unix = entry("/movies/A.mkv");
  h.library.addLocalEntries([win, unix]);
  h.library.removeLocalEntry(win.id);
  h.library.removeLocalEntry(unix.id);
  assert.equal(h.library.addLocalEntries([entry("d:/movies/a.mkv")]), 0);
  assert.equal(h.library.addLocalEntries([entry("/movies/a.mkv")]), 1);
});

test("explicit backup restore makes restored entries usable and clear resets exclusions", async () => {
  const h = harness();
  await h.library.localLibraryReady();
  const a = entry("/movies/a.mkv");
  h.library.addLocalEntries([a]);
  h.library.removeLocalEntry(a.id);
  assert.equal(h.library.restoreLocalLibrary(JSON.stringify([a])), true);
  assert.equal(h.library.addLocalEntries([a]), 1);
  h.library.removeLocalEntry(a.id);
  h.library.clearLocalLibrary();
  assert.equal(h.library.addLocalEntries([a]), 1);
});

function scanHarness(
  h: ReturnType<typeof harness>,
  files: LocalEntry[],
  settings = {},
  before = async (_count: number) => {},
) {
  const slots: any[] = [];
  let cursor = 0;
  const matched: string[] = [];
  const toasts: string[] = [];
  let picker: string | null = "/movies";
  const build = async (file: LocalEntry) => {
    matched.push(file.path);
    await before(matched.length);
    return file;
  };
  const { useLocalScan } = load(
    "src/views/library/local-tab/use-local-scan.ts",
    {
      react: {
        useCallback: (fn: unknown) => fn,
        useMemo: (fn: () => unknown) => fn(),
        useEffect: (fn: () => void) => fn(),
        useRef: (initial: unknown) => {
          const i = cursor++;
          return (slots[i] ??= { current: initial });
        },
        useState: (initial: unknown) => {
          const i = cursor++;
          if (!(i in slots)) slots[i] = initial;
          return [
            slots[i],
            (value: unknown) => {
              slots[i] = value;
            },
          ];
        },
      },
      "@/lib/fs-scope": { allowFsPaths: async () => {}, localLibraryPaths: () => [] },
      "@/lib/local-library": h.library,
      "@/lib/local-library/removals": h.removals,
      "@/lib/local-library/sidecars": { clearSidecarCache() {}, countNfoFor: async () => 0 },
      "@/lib/settings": { useSettings: () => ({ settings, update() {} }) },
      "@/lib/i18n": { useT: () => (text: string) => text },
      "./scan": { buildNfoEntry: build, buildTmdbEntry: build },
      "@tauri-apps/api/core": { invoke: async () => files },
      "@tauri-apps/plugin-dialog": { open: async () => picker },
    },
    h.storage,
  );
  return {
    matched,
    toasts,
    cancelPicker: () => {
      picker = null;
    },
    render: () => {
      cursor = 0;
      return useLocalScan({
        items: h.library.readLocalLibrary(),
        setToast: (text: string) => toasts.push(text),
      });
    },
  };
}

test("refresh and auto-scan skip removed files before metadata fetch; Add folder can restore", async () => {
  const h = harness();
  await h.library.localLibraryReady();
  const removed = entry("/movies/removed.mkv"),
    kept = entry("/movies/kept.mkv"),
    fresh = entry("/movies/new.mkv");
  h.library.addLocalEntries([removed, kept]);
  h.library.removeLocalEntry(removed.id);
  const scan = scanHarness(h, [removed, kept, fresh]);
  await scan.render().autoScan();
  assert.deepEqual(scan.matched, [fresh.path]);
  await scan.render().rescanFolder("/movies");
  let current = scan.render();
  assert.deepEqual(
    current.pending.files.map((e: LocalEntry) => e.path),
    [kept.path, fresh.path],
  );
  current.onPickMode("tmdb");
  await settle();
  assert.equal(
    h.library.readLocalLibrary().some((e: LocalEntry) => e.id === removed.id),
    false,
  );

  await scan.render().onAddFolder();
  current = scan.render();
  assert.equal(current.pending.restoreRemoved, true);
  assert.equal(
    h.removals.removedLocalPaths().has(removed.path),
    true,
    "opening import must not clear removals",
  );
  current.setPending(null);
  await scan.render().autoScan();
  assert.equal(h.removals.removedLocalPaths().has(removed.path), true, "cancel keeps removals");
  await scan.render().onAddFolder();
  scan.render().onPickMode("nfo");
  await settle();
  assert.equal(
    h.library.readLocalLibrary().some((e: LocalEntry) => e.id === removed.id),
    true,
  );
});

test("removing an entry while refresh metadata is pending cannot resurrect it", async () => {
  const h = harness();
  await h.library.localLibraryReady();
  const a = entry("/movies/a.mkv"),
    b = entry("/movies/b.mkv");
  h.library.addLocalEntries([a, b]);
  const scan = scanHarness(h, [a, b]);
  await scan.render().rescanFolder("/movies");
  scan.render().onPickMode("tmdb");
  h.library.removeLocalEntry(a.id);
  await settle();
  assert.deepEqual(
    h.library.readLocalLibrary().map((e: LocalEntry) => e.path),
    [b.path],
  );
});

test("scanned again, a film keeps the match picked by hand and the day it came", async () => {
  const h = harness();
  await h.library.localLibraryReady();
  const picked = entry("/movies/picked.mkv"),
    plain = entry("/movies/plain.mkv");
  h.library.addLocalEntries([picked, plain]);
  // What the match window writes.
  const match = { tmdbId: 7, imdbId: "tt7", poster: "right.jpg", title: "Right", year: 1999 };
  h.library.updateLocalEntries([picked.id], { ...match, type: "movie", needsReview: false });
  const guess = { tmdbId: 1, imdbId: "tt1", poster: "wrong.jpg", title: "Wrong", addedAt: 500 };
  const scan = scanHarness(h, [
    { ...picked, ...guess, size: 42, needsReview: true },
    { ...plain, ...guess },
  ]);
  await scan.render().rescanFolder("/movies");
  scan.render().onPickMode("tmdb");
  await settle();
  const now = new Map<string, LocalEntry>(
    h.library.readLocalLibrary().map((e: LocalEntry) => [e.id, e]),
  );
  assert.deepEqual(now.get(picked.id), {
    ...picked,
    ...match,
    type: "movie",
    needsReview: false,
    size: 42,
  });
  assert.equal(now.get(plain.id)!.title, "Wrong", "the others are looked up again");
  assert.equal(now.get(plain.id)!.addedAt, 1);
});

/** The app's own lookup, with TMDB answering what `answer` gives. */
function lookups(h: ReturnType<typeof harness>, answer: () => { ok: boolean; body?: object }) {
  return load(
    "src/views/library/local-tab/scan.ts",
    {
      "@/lib/local-library": h.library,
      "@/lib/providers/tmdb/tmdb-client": { effectiveTmdbLanguage: () => "" },
      "@/lib/providers/tmdb/tmdb-image-lang": { imageRequestLang: () => "" },
      "@/lib/local-library/sidecars": {},
      "@/lib/safe-fetch": {
        safeFetch: async () => {
          const { ok, body } = answer();
          return { ok, status: ok ? 200 : 503, json: async () => body };
        },
      },
    },
    h.storage,
  );
}

test("scanned again while TMDB can't be asked, a film keeps its match (BUG 450)", async () => {
  const h = harness();
  await h.library.localLibraryReady();
  const file = { path: "/movies/Heat.1995.mkv", filename: "Heat.1995.mkv", size: 9 };
  const parsed = h.library.parseFilename(file.filename);
  let answer: { ok: boolean; body?: object } = {
    ok: true,
    body: {
      results: [{ id: 949, title: "Heat", release_date: "1995-12-15", poster_path: "/h.jpg" }],
      vote_average: 8,
    },
  };
  const scan = lookups(h, () => answer);
  const add = async (key: string | null) => {
    h.library.addLocalEntries([
      { ...(await scan.buildTmdbEntry(file, parsed, key)), folder: "/movies" },
    ]);
    return h.library.readLocalLibrary()[0] as LocalEntry;
  };
  const first = await add("key");
  assert.equal(first.tmdbId, 949);
  answer = { ok: false };
  for (const key of ["key", null]) {
    const { tmdbId, poster, rating, title, unasked } = await add(key);
    assert.deepEqual(
      { tmdbId, poster, rating, title, unasked },
      { tmdbId: 949, poster: first.poster, rating: 8, title: "Heat", unasked: undefined },
    );
  }
  // An answer without a match is an answer.
  answer = { ok: true, body: { results: [] } };
  assert.equal((await add("key")).tmdbId, null);
});

test("a film keeps its details when TMDB answers only the search (BUG 450)", async () => {
  const h = harness();
  await h.library.localLibraryReady();
  const file = { path: "/movies/Heat.1995.mkv", filename: "Heat.1995.mkv", size: 9 };
  const parsed = h.library.parseFilename(file.filename);
  let details = false;
  let asked = 0;
  const body = {
    results: [{ id: 949, title: "Heat", release_date: "1995-12-15", poster_path: "/h.jpg" }],
    imdb_id: "tt0113277",
    runtime: 170,
    genres: [{ id: 80, name: "Crime" }],
  };
  const scan = lookups(h, () => ({ ok: ++asked % 2 === 1 || details, body }));
  const add = async () => {
    h.library.addLocalEntries([
      { ...(await scan.buildTmdbEntry(file, parsed, "key")), folder: "/movies" },
    ]);
    const { tmdbId, imdbId, runtime, genres, unasked } = h.library.readLocalLibrary()[0];
    return { tmdbId, imdbId, runtime, genres, unasked };
  };
  // New, and only half known: asked again at a later scan.
  const half = { tmdbId: 949, imdbId: null, runtime: null, genres: null, unasked: "failed" };
  assert.deepEqual(await add(), half);
  assert.deepEqual(await add(), half);
  details = true;
  const whole = {
    tmdbId: 949,
    imdbId: "tt0113277",
    runtime: 170,
    genres: ["Crime"],
    unasked: undefined,
  };
  assert.deepEqual(await add(), whole);
  details = false;
  assert.deepEqual(await add(), whole);
});

test("a film found while TMDB couldn't be asked is looked up later, without a message", async () => {
  const h = harness();
  await h.library.localLibraryReady();
  const waiting = { ...entry("/movies/a.mkv"), unasked: "failed" as const };
  const second = { ...entry("/movies/b.mkv"), unasked: "failed" as const };
  h.library.addLocalEntries([waiting, second]);
  const key = { tmdbKey: "key" };
  const down = scanHarness(h, [waiting, second], key);
  await down.render().autoScan();
  assert.deepEqual(down.matched, [waiting.path], "one try is enough while it is down");
  const up = scanHarness(h, [{ ...entry(waiting.path), tmdbId: 5 }, entry(second.path)], key);
  await up.render().autoScan();
  assert.deepEqual(up.matched, [waiting.path, second.path]);
  assert.deepEqual(up.toasts, []);
  assert.equal(h.library.readLocalLibrary().find((e: LocalEntry) => e.tmdbId === 5)?.addedAt, 1);
  await up.render().autoScan();
  assert.equal(up.matched.length, 2, "asked once");
});

for (const how of ["auto-scan", "refresh"])
  test(`a folder removed during the ${how} doesn't come back with its new files`, async () => {
    const h = harness();
    await h.library.localLibraryReady();
    const known = entry("/movies/known.mkv"),
      other = entry("/elsewhere/other.mkv", "/elsewhere");
    h.library.addLocalEntries([known, other]);
    const scan = scanHarness(h, [known, entry("/movies/fresh.mkv")]);
    let running: Promise<void> | undefined;
    if (how === "refresh") {
      await scan.render().rescanFolder("/movies");
      scan.render().onPickMode("tmdb");
    } else running = scan.render().autoScan();
    h.library.removeLocalFolder("/movies");
    await running;
    await settle();
    assert.equal(
      h.library.readLocalLibrary().some((e: LocalEntry) => e.folder === "/movies"),
      false,
    );
  });

// BUG 491: closed in the middle of a big first scan, everything looked up was lost.
test("a long scan keeps what it has done, and a folder removed meanwhile stays away", async () => {
  const h = harness();
  await h.library.localLibraryReady();
  const files = Array.from({ length: 60 }, (_, i) => entry(`/movies/${i}.mkv`));
  let go!: () => void;
  const wait = new Promise<void>((resolve) => (go = resolve));
  let reached!: () => void;
  const there = new Promise<void>((resolve) => (reached = resolve));
  const scan = scanHarness(h, files, {}, async (count) => {
    if (count !== 30) return;
    reached();
    await wait;
  });
  await scan.render().onAddFolder();
  scan.render().onPickMode("tmdb");
  await there;
  assert.equal(h.library.readLocalLibrary().length, 25);
  h.library.removeLocalFolder("/movies");
  go();
  for (let i = 0; i < 20; i++) await settle();
  assert.equal(scan.matched.length, 60);
  assert.equal(h.library.readLocalLibrary().length, 0);
});

import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The app's own core gives the streams back without fields it does not know.
let core = false;
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), { setTimeout, clearTimeout }),
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
});

const { runPipeline } = await import("../src/lib/streams/pipeline");
const { useAutoCandidates } = await import("../src/views/play-picker/use-auto-candidates");
const { bestAvailablePreDownloadStream } =
  await import("../src/components/player/episode-panel/pre-download-source");
const { cachedDebridPreparationSignature } = await import("../src/lib/debrid/playback-preparation");
const { pickModern, sortModern } = await import("../src/views/play-picker/modern/modern-rules");

const SURE = "The.Quiet.Show.S01E04.720p.WEB-DL.x264-TIDE.mkv";
const UNSURE = "The.Quiet.Show.The.Return.S01E04.2160p.BluRay.REMUX.HEVC-TIDE.mkv";
const episode = { season: 1, episode: 4 };

async function pickerOf(...names: string[]) {
  const data = names.map((name, i) => ({
    ...{ slug: "tb", id: String(i), hash: String(i + 1).repeat(40), name, size: 5e9 },
    files: [{ id: "0", name, size: 5e9 }],
  }));
  const store = {
    ...{ slug: "tb", name: "TorBox", listLibrary: async () => ({ ok: true, data }) },
    cacheCheck: async (hashes: string[]) => ({
      ok: true,
      data: Object.fromEntries(hashes.map((hash) => [hash, true])),
    }),
  };
  const result = await runPipeline(
    {
      request: { type: "series", ids: [], context: {} },
      query: { type: "series", imdbId: "tt1", title: "The Quiet Show", year: 2020, ...episode },
      ...{ addons: [], debrids: [store], score: { activeDebrids: ["tb"] } },
      trust: { kind: "series", expectedTitle: "The Quiet Show", disabled: true },
    } as any,
    new AbortController().signal,
  );
  return { picker: result.picker, store };
}

function candidatesOf(picker: any, more: object = {}): any[] {
  let found: any[] = [];
  function Probe() {
    found = useAutoCandidates({
      filteredPicker: { all: picker.all, allRaw: picker.all, primary: picker.primary },
      ...{ previousPlayback: null, sourceEntry: null, isCached: () => true },
      ...{ debrids: [{ slug: "tb" }], addons: null, hasStrongAddon: false },
      ...{ isTorrentioStream: () => false, preferredLangs: [], ...episode, ...more },
    } as any);
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return found;
}
const entryOf = (s: any) => ({
  ...{ infoHash: s.infoHash, fileIdx: s.fileIdx, addonId: s.addonId, savedAt: 1 },
  ...{ resolution: s.resolution, releaseGroup: s.releaseGroupNormalized, title: s.title },
});

test("an unsure file is listed last and is never the pick", async () => {
  const { picker } = await pickerOf(UNSURE, SURE);
  assert.deepEqual(
    picker.all.map((s) => [s.name, s.unsure]),
    [
      [SURE, undefined],
      [UNSURE, true],
    ],
  );
  assert.equal(picker.primary?.name, SURE);
  assert.ok(Object.values(picker.byTier).every((s) => s!.name === SURE));
});

test("Play and the next episode start only the sure one", async () => {
  const { picker } = await pickerOf(UNSURE, SURE);
  assert.deepEqual(
    candidatesOf(picker).map((s) => s.name),
    [SURE],
  );
  const unsure = entryOf(picker.all[1]);
  for (const remembered of [
    { previousPlayback: unsure },
    { sourceEntry: unsure, sourceEntryFirst: true },
    { sourceEntry: unsure, sourceEntryBestEffort: true },
  ])
    assert.ok(candidatesOf(picker, remembered).every((s) => s.name === SURE));
});

test("with only an unsure file nothing starts, and it is still there to choose", async () => {
  const { picker, store } = await pickerOf(UNSURE);
  assert.deepEqual(
    picker.all.map((s) => s.name),
    [UNSURE],
  );
  assert.equal(picker.primary, null);
  assert.deepEqual(picker.byTier, {});
  assert.deepEqual(candidatesOf(picker), []);
  assert.deepEqual(candidatesOf(picker, { hostSource: { infoHash: null } }), []);
  assert.equal(bestAvailablePreDownloadStream(picker.all, episode as any), null);
  assert.equal(cachedDebridPreparationSignature(picker.all, [store] as any, episode), "");
  const all = { list: picker.all, ranked: picker.all, preferred: picker.all[0] };
  assert.equal(pickModern({ ...all, failed: new Set() }), null);
});

test("sorting the list leaves the unsure ones behind the others", async () => {
  const { picker } = await pickerOf(UNSURE, SURE);
  for (const dir of ["asc", "desc"] as const)
    assert.deepEqual(
      sortModern(picker.all, { key: "resolution", dir } as any).map((s) => s.name),
      [SURE, UNSURE],
    );
});

test("the mark outlives the app's core, which hands the streams back without it", async () => {
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      transformCallback: () => 1,
      invoke: async (command: string, args: any) => {
        assert.equal(command, "streams_run_pipeline");
        core = true;
        const all = args.streams.map(({ unsure: _, ...s }: any) => ({
          ...s,
          ...{ score: 1, reasons: [], tier: "GOOD" },
        }));
        return { picker: { primary: all[0], byTier: { GOOD: all[0] }, all }, rejected: [] };
      },
    },
  });
  try {
    const { picker } = await pickerOf(UNSURE, SURE);
    assert.ok(core);
    assert.deepEqual(
      picker.all.map((s) => [s.name, s.unsure]),
      [
        [SURE, undefined],
        [UNSURE, true],
      ],
    );
    assert.equal(picker.primary?.name, SURE);
  } finally {
    delete (window as any).__TAURI_INTERNALS__;
  }
});

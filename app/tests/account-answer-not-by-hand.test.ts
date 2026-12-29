import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// What an account no longer lists was not taken off by the person in front of this device. It goes
// from the copy that is kept of that account, and no other device is told to take it off too.
const cw = await import("../src/lib/local-cw");
const nuvio = await import("../src/lib/nuvio/nuvio-sync");
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client");
const { buildNuvioPlaybackItems } = await import("../src/lib/nuvio/nuvio-playback");
const { absorbCloudAnimeCw } = await import("../src/lib/anime-cw-absorb");
const { takenOffIn } = await import("../src/lib/taken-off");
const { look, readBook } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here");
type SyncStores = Parameters<typeof syncLines>[0];
type Row = import("../src/lib/nuvio/nuvio-types").NuvioWatchProgress;

const ME = "p1";
const SLOT = "nuvio-1";
const LONG = 6000;
const row = (n: number, seconds = 600, when = Date.now() - 60_000): Row => ({
  profile_id: 1,
  content_id: `tt${n}`,
  content_type: "movie",
  progress_key: `tt${n}`,
  progress_seconds: seconds,
  duration_seconds: LONG,
  last_watched: when,
  updated_at: new Date(when).toISOString(),
});
const film = (n: number, t = Date.now() - 60_000) => ({
  id: `tt${n}`,
  type: "movie" as const,
  name: `Film ${n}`,
  positionMs: 600_000,
  durationMs: LONG * 1000,
  external: "nuvio" as const,
  t,
});
const six = [1, 2, 3, 4, 5, 6];
const ids = () =>
  cw
    .listLocalCw(undefined, SLOT)
    .map(({ id }) => id)
    .sort();
const lines = () =>
  syncLines({
    watching: () => cw.listLocalCw(undefined, SLOT),
    saveWatching: (entry) => cw.saveLocalCw(entry, SLOT),
    clearWatching: (id) => cw.clearLocalCw(id, SLOT),
    takenOff: takenOffHere(() => ME),
    playing: () => null,
  } as Partial<SyncStores> as SyncStores).filter(({ key }) => key === "watch|");

let account = 0;
let answer: Row[] = [];
globalThis.fetch = (async (url: unknown) => {
  if (String(url).includes("/rpc/")) return { ok: false, status: 404, json: async () => ({}) };
  return {
    ok: true,
    status: 200,
    json: async () => (String(url).includes("watch_progress") ? answer : []),
    text: async () => "",
    headers: new Headers({
      "Content-Range": answer.length
        ? `0-${answer.length - 1}/${answer.length}`
        : `*/${answer.length}`,
    }),
  };
}) as unknown as typeof fetch;

/** Six films are known here, to the account and to the other devices. */
function start(): string {
  localStorage.clear();
  cw.forgetLocalCw();
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: ME, profiles: [{ id: ME, isPrimary: true }] }),
  );
  localStorage.setItem("harbor.account-provider", "nuvio");
  const accountId = `account-${(account += 1)}`;
  saveNuvioState({
    session: {
      access_token: "made-up",
      refresh_token: "made-up",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      token_type: "bearer",
      user: { id: accountId },
    },
    profiles: [{ id: "one", name: "One", profile_index: 1, user_id: accountId }],
    activeProfileIndex: 1,
    lastSyncedAt: null,
  } as never);
  for (const n of six) cw.saveLocalCw(film(n), SLOT);
  answer = [];
  nuvio.writeCachedWatchProgress(1, six.map((n) => row(n)) as never, accountId);
  return accountId;
}

/** What the other devices are told to take off after `act`. */
async function told(act: () => unknown): Promise<string[]> {
  const now = Date.now();
  const book = readBook(null, now);
  look(book, lines(), now);
  assert.equal(Object.keys(book.items).length, six.length);
  await act();
  look(book, lines(), now + 1000);
  look(book, lines(), now + 2000);
  return Object.keys(book.items).filter((key) => book.items[key].v === null);
}
const notes = () => Object.keys(takenOffIn(cw.localCwStore(undefined, SLOT)));

test("an empty but complete answer of a Nuvio account takes nothing off elsewhere", async () => {
  start();
  assert.deepEqual(
    await told(async () => {
      assert.deepEqual(await nuvio.pullWatchProgressFromNuvio(1), []);
      assert.deepEqual(ids(), []);
    }),
    [],
  );
  assert.deepEqual(notes(), []);
});

test("one title less in the account, and one that was finished elsewhere", async () => {
  start();
  answer = [row(1, LONG - 10, Date.now()), ...[3, 4, 5, 6].map((n) => row(n))];
  assert.deepEqual(
    await told(async () => {
      await nuvio.pullWatchProgressFromNuvio(1);
      assert.ok(!ids().includes("tt1") && !ids().includes("tt2"), ids().join());
    }),
    [],
  );
  assert.deepEqual(notes(), []);
});

test("the rows on Home drop what the account dismissed or no longer has", async () => {
  start();
  const known = [3, 4, 5, 6].map((n) => row(n));
  assert.deepEqual(
    await told(() => {
      buildNuvioPlaybackItems(known, 1, [], new Set(["tt1"]), false, undefined, {
        clearMissingLocal: true,
      });
      assert.ok(!ids().includes("tt1") && !ids().includes("tt2"), ids().join());
    }),
    [],
  );
  assert.deepEqual(notes(), []);
});

test("an anime film that Stremio says is finished", () => {
  start();
  localStorage.setItem("harbor.account-provider", "stremio");
  const id = "kitsu:7";
  const early = Date.now() - 120_000;
  cw.saveLocalCw({ ...film(7, early), id, external: undefined, isAnime: true });
  assert.ok(cw.localCwEntryMerged(id, false));
  absorbCloudAnimeCw([
    {
      _id: id,
      type: "movie",
      name: "Film 7",
      removed: false,
      temp: true,
      _mtime: new Date().toISOString(),
      state: { timeOffset: LONG * 1000 - 1000, duration: LONG * 1000, video_id: id },
    } as never,
  ]);
  assert.equal(cw.localCwEntryMerged(id, false), null);
  assert.deepEqual(takenOffIn(cw.localCwStore(false)), {});
});

test("taken off by hand is still told, also right after such an answer", async () => {
  start();
  answer = [2, 3, 4, 5, 6].map((n) => row(n));
  assert.deepEqual(
    await told(async () => {
      await nuvio.pullWatchProgressFromNuvio(1);
      cw.clearLocalCw("tt3", SLOT);
      cw.clearLocalCwBatch(["tt4"], SLOT);
    }),
    ["watch|tt3|tt3", "watch|tt4|tt4"],
  );
});

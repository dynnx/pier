// Sam uses Alex's Stremio here and has an account of their own on another device. What Sam watches
// or takes off there is about Sam only, and nothing of it is missing once the sharing ends.
import assert from "node:assert/strict";
import test from "node:test";
import { mount, now, open, twoPeople, wait, act } from "./helpers/two-people.tsx";
import type { LinkSync } from "../src/views/big-picture/phone/use-link-sync.ts";
import type { SyncItems } from "../src/lib/tv-link/sync.ts";

const { useLinkSync } = await import("../src/views/big-picture/phone/use-link-sync.ts");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites.tsx");
const { look, merge } = await import("../src/lib/tv-link/sync.ts");
const { clearLocalCw, forgetLocalCw, listLocalCw, saveLocalCw } =
  await import("../src/lib/local-cw.ts");
const { readResumeMs, saveResumeMs } = await import("../src/lib/resume.ts");
const { readLocalEntries, toggleWatchlist } = await import("../src/lib/watchlist.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");

const FILM = "watch|tt100|tt100";
let sync: LinkSync | null = null;
function Sync() {
  sync = useLinkSync(true);
  return null;
}

const film = (id: string) => ({ id, type: "movie", name: `Film ${id}` });
const place = (id: string, seconds: number, t = Date.now() - 60_000) => ({
  ...film(id),
  type: "movie" as const,
  positionMs: seconds * 1000,
  durationMs: 6_000_000,
  t,
});
/** What each of them sees in Continue Watching. */
const placesOf = (id: string) => {
  forgetLocalCw();
  return listLocalCw(false, id).map((one) => `${one.id}@${one.positionMs / 1000}`);
};
const titles = () =>
  readLocalEntries()
    .map(({ id }) => id)
    .sort();
const items = () => sync!.cloud.book().items;

async function start(shares: boolean, settings: object = {}) {
  twoPeople("Pier", settings);
  const state = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
  Object.assign(state.profiles[1], { kid: null, shareStremioWith: shares ? "alex" : null });
  localStorage.setItem(PROFILES_KEY, JSON.stringify(state));
  forgetLocalCw();
  const close = await mount(
    <FavoritesProvider>
      <Sync />
    </FavoritesProvider>,
  );
  await wait(50);
  await act(async () => {
    toggleWatchlist(film("tt100"));
    toggleWatchlist(film("tt200"));
    saveLocalCw(place("tt100", 300), "alex");
    saveResumeMs("tt100", 300_000, undefined, undefined, undefined, 0.05, undefined, "alex");
  });
  await seen();
  return close;
}

const seen = () =>
  act(async () => {
    const { cloud } = sync!;
    look(cloud.book(), cloud.lines, Date.now());
    cloud.save(cloud.book());
  });

/** This arrives from the other device of whoever is open. */
async function arrives(incoming: SyncItems) {
  await seen();
  await act(async () => {
    const { cloud } = sync!;
    merge(cloud.book(), cloud.lines, incoming, Date.now(), cloud.save);
    cloud.save(cloud.book());
  });
  await seen();
}
const watched = (seconds: number, at = Date.now()): SyncItems => ({
  [FILM]: {
    at,
    v: { type: "movie", name: "Film tt100", poster: "", position: seconds, duration: 6000 },
  },
});

for (const cwPerProfile of [false, true])
  test(`Alex keeps their place whatever Sam does elsewhere${cwPerProfile ? ", with places per person" : ""}`, async () => {
    const close = await start(true, { cwPerProfile });
    try {
      await open("Sam");
      await arrives(watched(1500));
      assert.deepEqual(placesOf("alex"), ["tt100@300"], "after a play");
      assert.deepEqual(placesOf("sam"), ["tt100@1500"]);
      assert.equal(readResumeMs("tt100", undefined, undefined, "sam"), 1_500_000);

      await arrives({ [FILM]: { at: Date.now() + 1, v: null, h: 1 } });
      assert.deepEqual(placesOf("alex"), ["tt100@300"], "after taking it off");
      assert.deepEqual(placesOf("sam"), []);
      assert.equal(items()[FILM].v, null);

      await open("Alex");
      await seen();
      assert.deepEqual(placesOf("alex"), ["tt100@300"]);
      assert.equal((items()[FILM].v as { position: number }).position, 300);
      assert.equal(readResumeMs("tt100", undefined, undefined, "alex"), 300_000);
    } finally {
      await close();
    }
  });

test("what Alex watched is not told as Sam's", async () => {
  const close = await start(true);
  try {
    await open("Sam");
    await seen();
    assert.equal(items()[FILM], undefined);
  } finally {
    await close();
  }
});

test("what Sam plays and takes off here is still told", async () => {
  const close = await start(true);
  try {
    await open("Sam");
    await act(async () => saveLocalCw(place("tt500", 700), "sam"));
    await seen();
    const key = "watch|tt500|tt500";
    assert.equal((items()[key]?.v as { position: number })?.position, 700);
    // As Continue Watching does it: without saying whose.
    await act(async () => clearLocalCw("tt500"));
    await seen();
    assert.equal(items()[key].v, null);
    assert.equal(items()[key].h, 1);
  } finally {
    await close();
  }
});

test("once the sharing ends Sam's places are as they left them elsewhere", async () => {
  const close = await start(false);
  try {
    await open("Sam");
    await act(async () => saveLocalCw(place("tt700", 100), "sam"));
    await seen();
    await act(async () => now.updateProfile("sam", { shareStremioWith: "alex" }));
    await seen();
    const v = { type: "movie", name: "Film", poster: "", position: 900, duration: 6000 };
    await arrives({ "watch|tt700|tt700": { at: Date.now(), v } });
    await act(async () => now.updateProfile("sam", { shareStremioWith: null }));
    await seen();
    assert.deepEqual(placesOf("sam"), ["tt700@900"]);
    assert.deepEqual(placesOf("alex"), ["tt100@300"]);
    assert.notEqual(items()["watch|tt700|tt700"].v, null);
  } finally {
    await close();
  }
});

test("once the sharing ends Sam has the watchlist of their other devices", async () => {
  const close = await start(false);
  try {
    await open("Sam");
    await act(async () => {
      toggleWatchlist(film("tt400"));
      toggleWatchlist(film("tt600"));
    });
    await seen();
    await act(async () => now.updateProfile("sam", { shareStremioWith: "alex" }));
    await seen();
    const at = Date.now();
    const v = { type: "movie", name: "Film", poster: "" };
    await arrives({
      "watchlist|tt400": { at, v: null, h: 1 },
      // Alex has this one too.
      "watchlist|tt200": { at, v },
      "watchlist|tt300": { at, v },
    });
    assert.deepEqual(titles(), ["tt100", "tt200"], "Alex's list");

    await act(async () => now.updateProfile("sam", { shareStremioWith: null }));
    await seen();
    assert.deepEqual(titles(), ["tt200", "tt300", "tt600"]);
    for (const key of ["watchlist|tt200", "watchlist|tt300", "watchlist|tt600"])
      assert.notEqual(items()[key].v, null, key);
    assert.equal(items()["watchlist|tt400"].v, null);
  } finally {
    await close();
  }
});

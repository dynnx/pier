// Sam and Alex are both signed in to one Stremio account on this device. Anime places are copied
// from it, and nobody can tell who watched them. They are shown, but Sam's other devices only hear
// where Sam was (BUG 776).
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { SyncItems, SyncLine } from "../src/lib/tv-link/sync.ts";
import type { SyncStores } from "../src/lib/tv-link/sync-lines.ts";
import type { LocalCwEntry } from "../src/lib/local-cw.ts";
import type { LibraryItem } from "../src/lib/stremio.ts";
import type { LinkSync } from "../src/views/big-picture/phone/use-link-sync.ts";

const { useLinkSync } = await import("../src/views/big-picture/phone/use-link-sync.ts");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites.tsx");
const { emptyBook, look, merge, pick } = await import("../src/lib/tv-link/sync.ts");
const { syncLines } = await import("../src/lib/tv-link/sync-lines.ts");
const oldSync = await import("./fixtures/sync-1.6.0/sync.ts");
const { syncLines: oldLines } = await import("./fixtures/sync-1.6.0/sync-lines.ts");
const { clearLocalCw, forgetLocalCw, listLocalCw, localCwStore, saveLocalCw } =
  await import("../src/lib/local-cw.ts");
const { absorbCloudAnimeCw } = await import("../src/lib/anime-cw-absorb.ts");
const { stremioSessionKey } = await import("../src/lib/stremio-session.ts");
const { joinWithOwn } = await import("../src/lib/backup-join.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");

let sync: LinkSync | null = null;
function Sync() {
  sync = useLinkSync(true);
  return null;
}
const MIN = 60_000;
const T = Date.now() - 600 * MIN;
const place = (id: string, episode: number, t: number, seconds = 600): LocalCwEntry => ({
  id,
  type: "series",
  name: id,
  isAnime: true,
  source: "library",
  season: 1,
  episode,
  videoId: `${id}:${episode}`,
  positionMs: seconds * 1000,
  durationMs: 1_400_000,
  t,
});
/** What the account has, wherever it was watched. */
const inAccount = (id: string, episode: number, t: number, more: object = {}) =>
  ({
    _id: id,
    type: "series",
    name: id,
    removed: false,
    temp: false,
    _mtime: new Date(t).toISOString(),
    state: { video_id: `${id}:${episode}`, timeOffset: 300_000, duration: 1_400_000 },
    ...more,
  }) as unknown as LibraryItem;
const shown = () =>
  listLocalCw(undefined, "sam")
    .map(({ id, episode }) => `${id}:${episode}`)
    .sort();
const watching = (items: SyncItems) =>
  Object.fromEntries(Object.entries(items).filter(([key]) => key.startsWith("watch|")));
/** The places in the open person's file, and what it says was taken off. */
const file = () => {
  const items = Object.entries(watching(sync!.cloud.book().items));
  const names = (gone: boolean) =>
    items
      .filter(([, item]) => (item.v === null) === gone)
      .map(([key]) => key.slice(key.lastIndexOf("|") + 1))
      .sort();
  return { on: names(false), off: names(true) };
};
const seen = async () => {
  await wait(3);
  await act(async () => {
    const { cloud } = sync!;
    look(cloud.book(), cloud.lines, Date.now());
    cloud.save(cloud.book());
  });
  await wait(3);
};
const absorb = async (...items: LibraryItem[]) => {
  await act(async () => absorbCloudAnimeCw(items));
  await seen();
};
const signIn = (profile: string, user = "u1") =>
  localStorage.setItem(
    stremioSessionKey(profile),
    JSON.stringify({ authKey: `key-${profile}`, user: { _id: user } }),
  );
const signOut = (profile: string) => localStorage.removeItem(stremioSessionKey(profile));

async function start(both = true) {
  twoPeople("Pier");
  const state = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
  state.profiles[1].kid = null;
  localStorage.setItem(PROFILES_KEY, JSON.stringify(state));
  forgetLocalCw();
  signIn("sam");
  if (both) signIn("alex");
  const close = await mount(
    <FavoritesProvider>
      <Sync />
    </FavoritesProvider>,
  );
  await wait(50);
  await open("Sam");
  return close;
}
const watch = async (id: string, episode: number, t: number) => {
  await act(async () => saveLocalCw(place(id, episode, t), "sam"));
  await seen();
};

/** Sam's phone, with this version or with 1.6.0. */
function phone(old = false) {
  const code = (old ? oldSync : { emptyBook, look, merge, pick }) as typeof oldSync;
  const book = code.emptyBook();
  let list: LocalCwEntry[] = [];
  let off: Record<string, number> = {};
  const stores = {
    watching: () => list,
    saveWatching: (entry: LocalCwEntry) =>
      void (list = [...list.filter(({ id }) => id !== entry.id), entry]),
    clearWatching: (id: string) => void (list = list.filter((entry) => entry.id !== id)),
    playing: () => null,
    takenOff: {
      at: (_: string, id: string) => off[id],
      store: () => ({ name: "places", lost: false }),
      back: (_: string, here: Set<string>) =>
        void (off = Object.fromEntries(Object.entries(off).filter(([id]) => !here.has(id)))),
    },
  } as unknown as SyncStores;
  const make = (old ? oldLines : syncLines) as unknown as typeof syncLines;
  const lines = make(stores).filter((line: SyncLine) => line.key === "watch|") as any[];
  return {
    has: () => list.map(({ id, episode }) => `${id}:${episode}`).sort(),
    watch: (id: string, episode: number, t: number) => stores.saveWatching(place(id, episode, t)),
    takesOff: (id: string) => {
      stores.clearWatching(id);
      off[id] = Date.now();
    },
    async meets() {
      await wait(3);
      code.look(book, lines, Date.now());
      await seen();
      await act(async () => {
        const { cloud } = sync!;
        const theirs = structuredClone(watching(book.items as SyncItems));
        merge(cloud.book(), cloud.lines, theirs, Date.now(), cloud.save);
        cloud.save(cloud.book());
      });
      code.merge(book, lines, structuredClone(watching(sync!.cloud.book().items)), Date.now());
      await seen();
      code.look(book, lines, Date.now());
      await wait(3);
    },
  };
}

for (const old of [false, true])
  test(`Alex further on takes nothing off Sam's phone${old ? " with 1.6.0" : ""}`, async () => {
    const close = await start();
    try {
      const mine = phone(old);
      await watch("kitsu:1", 2, T);
      await mine.meets();
      await absorb(inAccount("kitsu:1", 5, T + MIN), inAccount("kitsu:9", 3, T + MIN));
      await mine.meets();
      assert.deepEqual(shown(), ["kitsu:1:5", "kitsu:9:3"], "shown as before");
      assert.deepEqual(file(), { on: ["kitsu:1:2"], off: [] });
      assert.deepEqual(mine.has(), ["kitsu:1:2"]);
      // What the phone says goes on Sam's own place; the account is still further on.
      mine.watch("kitsu:1", 3, T + MIN / 2);
      await mine.meets();
      // 1.6.0 says it was watched just now, so there it is the newest.
      assert.deepEqual(shown(), [old ? "kitsu:1:3" : "kitsu:1:5", "kitsu:9:3"]);
      assert.deepEqual([file().on, mine.has()], [["kitsu:1:3"], ["kitsu:1:3"]]);
      // Sam plays on here, further than Alex.
      await watch("kitsu:1", 6, Date.now());
      await mine.meets();
      assert.deepEqual([shown(), mine.has()], [["kitsu:1:6", "kitsu:9:3"], ["kitsu:1:6"]]);
    } finally {
      await close();
    }
  });

test("Sam further on than Alex stays where Sam is", async () => {
  const close = await start();
  try {
    await watch("kitsu:1", 5, T);
    await absorb(inAccount("kitsu:1", 2, T + MIN));
    assert.deepEqual([shown(), file()], [["kitsu:1:5"], { on: ["kitsu:1:5"], off: [] }]);
  } finally {
    await close();
  }
});

test("what Alex takes off or finishes takes nothing off Sam's file", async () => {
  const close = await start();
  try {
    await watch("kitsu:1", 2, T);
    await act(async () => saveLocalCw({ ...place("kitsu:7", 1, T), type: "movie" }, "sam"));
    await absorb(inAccount("kitsu:1", 5, T + MIN), inAccount("kitsu:7", 1, T + MIN));
    const over = { video_id: "kitsu:7:1", timeOffset: 1_390_000, duration: 1_400_000 };
    await absorb(
      inAccount("kitsu:1", 5, T + 2 * MIN, { removed: true }),
      inAccount("kitsu:7", 1, T + 2 * MIN, { type: "movie", state: over }),
    );
    assert.deepEqual(file(), { on: ["kitsu:1:2", "kitsu:7:1"], off: [] });
    assert.ok(shown().includes("kitsu:7:1"), "Sam isn't through it");
  } finally {
    await close();
  }
});

test("Sam takes off by hand: told, and from another device only Sam's own place goes", async () => {
  const close = await start();
  try {
    const mine = phone();
    await watch("kitsu:1", 2, T);
    await watch("kitsu:2", 2, T);
    await mine.meets();
    const later = Date.now() + 60 * MIN;
    await absorb(inAccount("kitsu:1", 5, T + MIN), inAccount("kitsu:2", 5, later));
    await act(async () => clearLocalCw("kitsu:1"));
    await mine.meets();
    assert.deepEqual([shown(), mine.has()], [["kitsu:2:5"], ["kitsu:2:2"]]);
    mine.takesOff("kitsu:2");
    await mine.meets();
    assert.deepEqual([shown(), mine.has()], [["kitsu:2:5"], []]);
    assert.deepEqual(file(), { on: [], off: ["kitsu:1:2", "kitsu:2:2"] });
    // The account is asked again, and Sam's removal is still a removal.
    await absorb(inAccount("kitsu:2", 5, later));
    assert.deepEqual(file(), { on: [], off: ["kitsu:1:2", "kitsu:2:2"] });
  } finally {
    await close();
  }
});

for (const how of ["Alex signs out", "Sam alone is asked again after a restart"])
  test(`once nobody shares the account Sam is where Sam was: ${how}`, async () => {
    const close = await start();
    try {
      await watch("kitsu:1", 2, T);
      const cloud = [inAccount("kitsu:1", 5, T + MIN), inAccount("kitsu:9", 3, T + MIN)];
      await absorb(...cloud);
      signOut("alex");
      if (how !== "Alex signs out") forgetLocalCw();
      await seen();
      assert.deepEqual([shown(), file()], [["kitsu:1:2"], { on: ["kitsu:1:2"], off: [] }]);
      await absorb(...cloud);
      assert.deepEqual([shown(), file()], [["kitsu:1:2"], { on: ["kitsu:1:2"], off: [] }]);
      // From now on the account is Sam's alone, as before.
      await absorb(inAccount("kitsu:1", 6, T + 9 * MIN));
      assert.deepEqual([shown(), file().on], [["kitsu:1:6"], ["kitsu:1:6"]]);
    } finally {
      await close();
    }
  });

test("an account of one's own is as before", async () => {
  const close = await start(false);
  try {
    await watch("kitsu:1", 2, T);
    await absorb(inAccount("kitsu:1", 5, T + MIN), inAccount("kitsu:9", 3, T + MIN));
    assert.deepEqual(shown(), ["kitsu:1:5", "kitsu:9:3"]);
    assert.deepEqual(file().on, ["kitsu:1:5", "kitsu:9:3"]);
    assert.ok(!localStorage.getItem(localCwStore(false, "sam"))!.includes("fromShared"));
  } finally {
    await close();
  }
});

test("places from 1.6.0, without a mark, stay and are still told", async () => {
  const close = await start(false);
  try {
    // As 1.6.0 kept them: the account's place without a word about it.
    await absorb(inAccount("kitsu:1", 5, T), inAccount("kitsu:9", 3, T));
    const mine = phone(true);
    await mine.meets();
    signIn("alex");
    forgetLocalCw();
    await mine.meets();
    assert.deepEqual(file(), { on: ["kitsu:1:5", "kitsu:9:3"], off: [] });
    await absorb(inAccount("kitsu:1", 7, T + MIN), inAccount("kitsu:9", 3, T));
    await mine.meets();
    assert.deepEqual(shown(), ["kitsu:1:7", "kitsu:9:3"]);
    assert.deepEqual([file().off, mine.has()], [[], ["kitsu:1:5", "kitsu:9:3"]]);
  } finally {
    await close();
  }
});

test("a backup brings back the newest place of Sam beside the one of the account", async () => {
  const close = await start();
  try {
    const store = localCwStore(false, "sam");
    await watch("kitsu:1", 3, T + MIN);
    const backup = { [store]: localStorage.getItem(store)! };
    localStorage.removeItem(store);
    forgetLocalCw();
    await watch("kitsu:1", 2, T);
    await absorb(inAccount("kitsu:1", 5, T + 2 * MIN));
    joinWithOwn(backup, (key: string) => localStorage.getItem(key), Date.now());
    const [entry] = Object.values(JSON.parse(backup[store])) as LocalCwEntry[];
    assert.deepEqual([entry.episode, entry.fromShared?.own?.episode], [5, 3]);
  } finally {
    await close();
  }
});

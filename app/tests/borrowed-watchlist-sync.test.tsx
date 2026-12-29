// Sam uses Alex's Stremio on this device, and has other devices. Alex's watchlist is what Sam sees
// here, and only what is Sam's own may reach Sam's file (BUG 585).
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { SyncItems, SyncLine } from "../src/lib/tv-link/sync.ts";
import type { SyncStores } from "../src/lib/tv-link/sync-lines.ts";
import type { LocalEntry } from "../src/lib/watchlist.ts";
import type { LinkSync } from "../src/views/big-picture/phone/use-link-sync.ts";

const { useLinkSync } = await import("../src/views/big-picture/phone/use-link-sync.ts");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites.tsx");
const { emptyBook, look, merge, pick } = await import("../src/lib/tv-link/sync.ts");
const { syncLines } = await import("../src/lib/tv-link/sync-lines.ts");
const oldSync = await import("./fixtures/sync-1.6.0/sync.ts");
const { syncLines: oldLines } = await import("./fixtures/sync-1.6.0/sync-lines.ts");
const { takenOffIn } = await import("../src/lib/taken-off.ts");
const {
  addToWatchlist,
  ownWatchlistStore,
  readLocalEntries,
  removeFromWatchlist,
  removeFromWatchlistEntry,
  setLocalWatchlistAcknowledged,
  toggleWatchlist,
  watchlistStore,
} = await import("../src/lib/watchlist.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");

let sync: LinkSync | null = null;
function Sync() {
  sync = useLinkSync(true);
  return null;
}

const film = (id: string) => ({ id, type: "movie", name: `Film ${id}` });
const ids = (list: Array<{ id: string }>) => list.map(({ id }) => id).sort();
const seenHere = () => ids(readLocalEntries());
const ownOf = (id: string) =>
  ids(JSON.parse(localStorage.getItem(ownWatchlistStore(id)) ?? "[]") as LocalEntry[]);
const file = () => sync!.cloud.book().items;
const listed = (items: SyncItems) =>
  Object.keys(items)
    .filter((key) => key.startsWith("watchlist|") && items[key].v !== null)
    .map((key) => key.slice("watchlist|".length))
    .sort();
const seen = () =>
  act(async () => {
    const { cloud } = sync!;
    look(cloud.book(), cloud.lines, Date.now());
    cloud.save(cloud.book());
  });
const tick = () => wait(3);
const press = async (doIt: () => unknown) => {
  await tick();
  await act(async () => void doIt());
  await seen();
  await tick();
};

/** Another device of the open person, with this version or with 1.6.0. */
function elsewhere(old = false) {
  const code = (old ? oldSync : { emptyBook, look, merge, pick }) as typeof oldSync;
  const book = code.emptyBook();
  let list: LocalEntry[] = [];
  let off: Record<string, number> = {};
  const put = (entry: { id: string }, on: boolean, at = Date.now()) => {
    list = list.filter(({ id }) => id !== entry.id);
    if (on) list.push({ ...film(entry.id), type: "movie", addedAt: at, syncedAt: at });
  };
  const stores = {
    watchlist: () => list,
    setWatchlist: put,
    takenOff: {
      at: (_: string, id: string) => off[id],
      store: () => ({ name: "list", lost: false }),
      back: (_: string, here: Set<string>) =>
        void (off = Object.fromEntries(Object.entries(off).filter(([id]) => !here.has(id)))),
    },
  } as unknown as SyncStores;
  const make = (old ? oldLines : syncLines) as unknown as typeof syncLines;
  const lines = make(stores).filter((line) => line.key === "watchlist|") as any[];
  return {
    titles: () => ids(list),
    puts: (id: string) => put({ id }, true),
    takes: (id: string) => {
      put({ id }, false);
      off[id] = Date.now();
    },
    /** Both read the person's file and write what they know in it, one after the other. */
    async meets() {
      const others = (items: SyncItems) =>
        Object.fromEntries(Object.entries(items).filter(([key]) => key.startsWith("watchlist|")));
      await tick();
      code.look(book, lines, Date.now());
      await seen();
      await act(async () => {
        const { cloud } = sync!;
        const theirs = structuredClone(others(book.items as SyncItems));
        merge(cloud.book(), cloud.lines, theirs, Date.now(), cloud.save);
        cloud.save(cloud.book());
      });
      code.merge(book, lines, structuredClone(others(file())) as any, Date.now());
      await seen();
      code.look(book, lines, Date.now());
      await tick();
    },
  };
}

async function start(shares: boolean, kid: object | null = null) {
  twoPeople("Pier");
  const state = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
  Object.assign(state.profiles[1], { kid, shareStremioWith: shares ? "alex" : null });
  localStorage.setItem(PROFILES_KEY, JSON.stringify(state));
  const close = await mount(
    <FavoritesProvider>
      <Sync />
    </FavoritesProvider>,
  );
  await wait(50);
  await press(() => ["tt100", "tt200"].forEach((id) => toggleWatchlist(film(id))));
  return close;
}
const share = async (withWhom: string | null) => {
  await act(async () => now.updateProfile("sam", { shareStremioWith: withWhom }));
  await seen();
};

const child = { age: 7, curfewMinutes: null, parentPinHash: null };
for (const kid of [null, child]) {
  const who = kid ? "a child" : "a grown-up";
  test(`the other one's titles are not told as those of ${who}`, async () => {
    const close = await start(true, kid);
    try {
      await open("Sam");
      const phone = elsewhere();
      phone.puts("tt900");
      await phone.meets();
      assert.deepEqual(seenHere(), ["tt100", "tt200"], "Alex's list is still what Sam sees");
      assert.deepEqual(listed(file()), ["tt900"]);
      assert.deepEqual(phone.titles(), ["tt900"]);
      assert.deepEqual(ownOf("sam"), ["tt900"]);
    } finally {
      await close();
    }
  });

  test(`what the other one takes off stays for ${who}`, async () => {
    const close = await start(true, kid);
    try {
      const phone = elsewhere();
      await open("Sam");
      phone.puts("tt100");
      await phone.meets();
      await open("Alex");
      await press(() => toggleWatchlist(film("tt100")));
      assert.deepEqual(ownOf("alex"), ["tt200"]);
      await open("Sam");
      await phone.meets();
      assert.deepEqual(phone.titles(), ["tt100"]);
      assert.deepEqual(ownOf("sam"), ["tt100"]);
      await open("Alex");
      await seen();
      assert.equal(file()["watchlist|tt100"].v, null, "Alex did take it off");
    } finally {
      await close();
    }
  });
}

const adds = {
  toggleWatchlist: () => toggleWatchlist(film("tt500")),
  addToWatchlist: () => addToWatchlist(film("tt500")),
  setLocalWatchlistAcknowledged: () => setLocalWatchlistAcknowledged(film("tt500"), true),
};
const takes = {
  toggleWatchlist: () => toggleWatchlist(film("tt500")),
  removeFromWatchlist: () => removeFromWatchlist("tt500"),
  removeFromWatchlistEntry: () => removeFromWatchlistEntry(film("tt500")),
  setLocalWatchlistAcknowledged: () => setLocalWatchlistAcknowledged(film("tt500"), false),
};
for (const [name, add] of Object.entries(adds))
  test(`${name}: what Sam puts on here is on both lists and on Sam's phone`, async () => {
    const close = await start(true);
    try {
      await open("Sam");
      const phone = elsewhere();
      await phone.meets();
      await press(add);
      await phone.meets();
      assert.deepEqual(phone.titles(), ["tt500"]);
      assert.deepEqual([ownOf("alex"), ownOf("sam")], [["tt100", "tt200", "tt500"], ["tt500"]]);
    } finally {
      await close();
    }
  });
for (const [name, take] of Object.entries(takes))
  test(`${name}: what Sam takes off here leaves both lists and Sam's phone`, async () => {
    const close = await start(true);
    try {
      await open("Sam");
      const phone = elsewhere();
      phone.puts("tt600");
      await press(adds.toggleWatchlist);
      await phone.meets();
      assert.deepEqual(phone.titles(), ["tt500", "tt600"]);
      await press(take);
      await phone.meets();
      assert.deepEqual(phone.titles(), ["tt600"]);
      assert.deepEqual([ownOf("alex"), ownOf("sam")], [["tt100", "tt200"], ["tt600"]]);
    } finally {
      await close();
    }
  });

for (const old of [false, true])
  test(`back on their own account Sam has the list of the ${old ? "phone with 1.6.0" : "phone"}`, async () => {
    const close = await start(false);
    try {
      await open("Sam");
      const phone = elsewhere(old);
      await press(() => toggleWatchlist(film("tt400")));
      await phone.meets();
      await share("alex");
      phone.puts("tt600");
      phone.takes("tt400");
      await phone.meets();
      await press(() => toggleWatchlist(film("tt500")));
      await phone.meets();
      assert.deepEqual(seenHere(), ["tt100", "tt200", "tt500"]);
      await share(null);
      await phone.meets();
      assert.deepEqual(seenHere(), ["tt500", "tt600"]);
      assert.deepEqual(phone.titles(), ["tt500", "tt600"]);
      await press(() => toggleWatchlist(film("tt600")));
      await phone.meets();
      assert.deepEqual(phone.titles(), ["tt500"], "and taking off works as before");
      assert.deepEqual(ownOf("alex"), ["tt100", "tt200", "tt500"]);
    } finally {
      await close();
    }
  });

/** The version before the repair told Alex's list as Sam's: its last look, with its notes. */
async function asBefore() {
  await act(async () => {
    const { cloud } = sync!;
    const stores = {
      watchlist: readLocalEntries,
      setWatchlist: () => {},
      takenOff: {
        at: (_: string, id: string) => takenOffIn(watchlistStore())[id],
        store: () => ({ name: watchlistStore(), lost: false }),
        back: () => {},
      },
    } as unknown as SyncStores;
    const lines = syncLines(stores).filter((line: SyncLine) => line.key === "watchlist|");
    look(cloud.book(), lines, Date.now());
    cloud.save(cloud.book());
  });
}

const ownLists: Record<string, string | null> = {
  "a list of their own": JSON.stringify([{ ...film("tt700"), addedAt: 5 }]),
  "no list of their own": null,
  "an empty list of their own": "[]",
  "a damaged list of their own": '[{"id":"tt7',
  "something else in its place": '{"id":"tt700"}',
};
for (const [name, own] of Object.entries(ownLists))
  test(`the first start after the update takes nothing off, with ${name}`, async () => {
    const close = await start(false);
    try {
      await open("Sam");
      // From before the repair: Sam's phone and file have one more than this device ever had.
      const phone = elsewhere();
      phone.puts("tt800");
      const key = ownWatchlistStore("sam");
      await share("alex");
      await act(async () => {
        if (own === null) localStorage.removeItem(key);
        else localStorage.setItem(key, own);
        await asBefore();
      });
      const told = listed(file());
      assert.deepEqual(told, ["tt100", "tt200"]);
      await seen();
      await phone.meets();
      await phone.meets();
      const known = [
        "tt100",
        "tt200",
        ...(name === "a list of their own" ? ["tt700"] : []),
        "tt800",
      ];
      assert.deepEqual(listed(file()), known);
      assert.deepEqual(phone.titles(), known, "nothing left the phone");
      assert.deepEqual(ownOf("alex"), ["tt100", "tt200"]);
      const unreadable = own !== null && !Array.isArray(tryRead(own));
      if (unreadable) assert.equal(localStorage.getItem(key), own, "left as it is");
      else assert.deepEqual(ownOf("sam"), known);
      if (unreadable) return;
      await press(() => toggleWatchlist(film("tt100")));
      await phone.meets();
      assert.ok(!phone.titles().includes("tt100"), "Sam can still take off what isn't theirs");
    } finally {
      await close();
    }
  });
function tryRead(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

test("an own list that goes missing or gets damaged while sharing takes nothing off", async () => {
  const close = await start(true);
  try {
    await open("Sam");
    const phone = elsewhere();
    phone.puts("tt700");
    await phone.meets();
    localStorage.removeItem(ownWatchlistStore("sam"));
    await phone.meets();
    assert.deepEqual(ownOf("sam"), ["tt700"], "it comes back from the file");
    localStorage.setItem(ownWatchlistStore("sam"), "[{");
    await phone.meets();
    assert.deepEqual([phone.titles(), listed(file())], [["tt700"], ["tt700"]]);
    await share(null);
    await phone.meets();
    assert.deepEqual([phone.titles(), listed(file())], [["tt700"], ["tt700"]]);
    assert.deepEqual(seenHere(), ["tt700"]);
  } finally {
    await close();
  }
});

const season = (id: string) => ({ id, type: "series", name: id, imdbId: "tt900" });
const seasonOff = {
  "in the Library": () => removeFromWatchlistEntry(season("kitsu:10")),
  "in the menu of a card": () => setLocalWatchlistAcknowledged(season("kitsu:10"), false),
};
for (const [where, takeOff] of Object.entries(seasonOff))
  test(`taking one season off ${where} leaves the other season with the same IMDb id`, async () => {
    const close = await start(true);
    try {
      await open("Sam");
      const phone = elsewhere();
      await press(() => ["kitsu:10", "kitsu:20"].forEach((id) => addToWatchlist(season(id))));
      await phone.meets();
      assert.deepEqual(phone.titles(), ["kitsu:10", "kitsu:20"]);
      await press(takeOff);
      await phone.meets();
      assert.deepEqual(phone.titles(), ["kitsu:20"]);
      assert.deepEqual(ownOf("sam"), ["kitsu:20"]);
    } finally {
      await close();
    }
  });

test("putting a series on under its IMDb id leaves its seasons on the own list", async () => {
  const close = await start(true);
  try {
    await open("Sam");
    await press(() => {
      for (const id of ["kitsu:10", "kitsu:20", "tt900"]) addToWatchlist(season(id));
      assert.deepEqual(ownOf("sam"), ["kitsu:10", "kitsu:20", "tt900"]);
    });
  } finally {
    await close();
  }
});

test("with the storage full, the newest own list is the one that goes on", async () => {
  const close = await start(false);
  const storage = Object.getPrototypeOf(localStorage) as Storage;
  const real = storage.setItem;
  let full = true;
  storage.setItem = function (key: string, value: string) {
    if (full && key === ownWatchlistStore("sam"))
      throw new DOMException("full", "QuotaExceededError");
    real.call(this, key, value);
  };
  try {
    await open("Sam");
    const phone = elsewhere();
    // Only in memory.
    await press(() => ["tt500", "tt501"].forEach((id) => toggleWatchlist(film(id))));
    await share("alex");
    await press(() => toggleWatchlist(film("tt600")));
    await press(() => removeFromWatchlist("tt501"));
    phone.puts("tt700");
    await phone.meets();
    assert.deepEqual(phone.titles(), ["tt500", "tt600", "tt700"]);
    assert.deepEqual(ownOf("sam"), [], "nothing could be saved yet");
    full = false;
    await press(() => toggleWatchlist(film("tt800")));
    assert.deepEqual(ownOf("sam"), ["tt500", "tt600", "tt700", "tt800"]);
    await share(null);
    assert.deepEqual(seenHere(), ["tt500", "tt600", "tt700", "tt800"]);
  } finally {
    storage.setItem = real;
    await close();
  }
});

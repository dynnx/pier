// What somebody else takes off in a Stremio account that two people here use is never told as a
// removal of the other one, so it leaves none of their own devices (BUG 585).
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { LinkSync } from "../src/views/big-picture/phone/use-link-sync.ts";

type Item = Record<string, unknown> & { _id: string };
let account: Item[] = [];
globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
  if (!String(input).includes("strem.io")) throw new Error("No network in this test");
  const name = String(input).split("/").pop();
  const body = JSON.parse(init?.body ?? "{}");
  let result: unknown = [];
  if (name === "datastoreMeta") result = account.map((item) => [item._id, item._mtime]);
  if (name === "datastoreGet")
    result = account.filter((item) => body.all || body.ids.includes(item._id));
  return new Response(JSON.stringify({ result }), { status: 200 });
}) as unknown as typeof fetch;

const { useLinkSync } = await import("../src/views/big-picture/phone/use-link-sync.ts");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites.tsx");
const { look } = await import("../src/lib/tv-link/sync.ts");
const { refreshWatchlistAggregates } = await import("../src/lib/watchlist-sync.tsx");
const { placeSyncedWatchlist, readLocalEntries, toggleWatchlist } =
  await import("../src/lib/watchlist.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");
const { stremioSessionKey } = await import("../src/lib/stremio-session.ts");

let sync: LinkSync | null = null;
function Sync() {
  sync = useLinkSync(true);
  return null;
}
const film = (id: string) => ({ id, type: "movie", name: `Film ${id}` });
const told = (id: string) => sync!.cloud.book().items[`watchlist|${id}`];
const here = () => readLocalEntries().map(({ id }) => id);
const seen = async () => {
  await wait(3);
  await act(async () => {
    const { cloud } = sync!;
    look(cloud.book(), cloud.lines, Date.now());
    cloud.save(cloud.book());
  });
  await wait(3);
};
const press = async (id: string) => {
  await act(async () => void toggleWatchlist(film(id)));
  await seen();
};
async function start(change: (sam: Record<string, unknown>) => void = () => {}) {
  twoPeople("Pier");
  const state = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
  change(state.profiles[1]);
  localStorage.setItem(PROFILES_KEY, JSON.stringify(state));
  const close = await mount(
    <FavoritesProvider>
      <Sync />
    </FavoritesProvider>,
  );
  await wait(50);
  return close;
}
const signIn = (profile: string, user: string | undefined, authKey: string) =>
  localStorage.setItem(
    stremioSessionKey(profile),
    JSON.stringify({ authKey, user: user ? { _id: user } : {} }),
  );

test("what Alex takes off is not told as Sam's, who uses Alex's account", async () => {
  const close = await start((sam) => (sam.shareStremioWith = "alex"));
  try {
    await press("tt100");
    await open("Sam");
    await act(async () => void placeSyncedWatchlist(film("tt100"), true));
    // Sam's own devices have it too.
    await press("tt300");
    await press("tt100");
    await press("tt100");
    assert.notEqual(told("tt100").v, null);
    await open("Alex");
    await press("tt100");
    assert.equal(told("tt100").v, null, "Alex did take it off");
    await open("Sam");
    await seen();
    assert.notEqual(told("tt100").v, null);
    await press("tt300");
    assert.equal(told("tt300").v, null, "Sam did take this one off");
  } finally {
    await close();
  }
});

/** Both films are on Sam's list and in the account; then tt100 is taken off with Stremio's app. */
async function takenOffAtStremio(key: string) {
  const at = Date.now();
  account = ["tt100", "tt200"].map((_id) => ({
    _id,
    type: "movie",
    name: _id,
    removed: false,
    temp: false,
    _mtime: new Date(at - 60_000).toISOString(),
    state: { timeOffset: 0, duration: 0 },
  }));
  await act(async () => {
    for (const id of ["tt100", "tt200"]) placeSyncedWatchlist(film(id), true);
  });
  await seen();
  const ask = () => act(async () => void (await refreshWatchlistAggregates(key, false, false)));
  await ask();
  await seen();
  const _mtime = new Date(Date.now() + 1000).toISOString();
  account = account.map((item) =>
    item._id === "tt100" ? { ...item, removed: true, _mtime } : item,
  );
  await ask();
  await seen();
  assert.deepEqual(here(), ["tt200"], "it leaves the list on this device, as before");
}

const accounts: Array<[string, () => void, boolean]> = [
  [
    "both signed in to it, each with a key of their own",
    () => (signIn("alex", "u1", "key-a"), signIn("sam", "u1", "key-s")),
    false,
  ],
  [
    "both signed in with one key, without the name of the account",
    () => (signIn("alex", undefined, "key-s"), signIn("sam", undefined, "key-s")),
    false,
  ],
  [
    "Alex has another account",
    () => (signIn("alex", "u2", "key-a"), signIn("sam", "u1", "key-s")),
    true,
  ],
  ["Alex has no account", () => signIn("sam", "u1", "key-s"), true],
];
for (const [name, signs, tells] of accounts)
  test(`taken off with Stremio's app, ${name}: ${tells ? "told" : "not told"}`, async () => {
    const close = await start();
    try {
      await open("Sam");
      signs();
      await takenOffAtStremio("key-s");
      assert.equal(told("tt100").v === null, tells);
      assert.notEqual(told("tt200").v, null);
      await press("tt200");
      assert.equal(told("tt200").v, null, "a removal by hand always is");
    } finally {
      await close();
    }
  });

test("the owner's own removal with Stremio's app is told when somebody only picked the account", async () => {
  const close = await start((sam) => (sam.shareStremioWith = "alex"));
  try {
    signIn("alex", "u1", "key-a");
    // A sign-in of Sam's own from before.
    signIn("sam", "u1", "key-s");
    await takenOffAtStremio("key-a");
    assert.equal(told("tt100").v, null);
  } finally {
    await close();
  }
});

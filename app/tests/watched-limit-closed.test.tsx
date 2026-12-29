// BUG 614: each device has its own limit for "watched". A film that goes on elsewhere counts as
// watched here. Closed right after that place was written, Pier took the film for one the person
// had taken off, and the next sync told the other devices so.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";
import type { LinkSync } from "../src/views/big-picture/phone/use-link-sync.ts";
import type { SyncItems } from "../src/lib/tv-link/sync.ts";

const { useLinkSync } = await import("../src/views/big-picture/phone/use-link-sync.ts");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites.tsx");
const { look, merge } = await import("../src/lib/tv-link/sync.ts");
const { forgetLocalCw, listLocalCw, saveLocalCw } = await import("../src/lib/local-cw.ts");

const FILM = "watch|tt100|tt100";
let sync: LinkSync | null = null;
function Sync() {
  sync = useLinkSync(true);
  return null;
}
const start = async () => {
  forgetLocalCw();
  const close = await mount(
    <FavoritesProvider>
      <Sync />
    </FavoritesProvider>,
  );
  await wait(50);
  return close;
};
const seen = () =>
  act(async () => {
    const { cloud } = sync!;
    look(cloud.book(), cloud.lines, Date.now());
    cloud.save(cloud.book());
  });
const disk = () => {
  const all: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++)
    all[localStorage.key(i)!] = localStorage.getItem(localStorage.key(i)!)!;
  return all;
};

test("closed at any moment after a film went on elsewhere, it isn't told as taken off", async () => {
  twoPeople("Pier");
  let close = await start();
  await act(async () =>
    saveLocalCw(
      {
        id: "tt100",
        type: "movie",
        name: "Film",
        positionMs: 4_800_000,
        durationMs: 6_000_000,
        t: Date.now() - 60_000,
      },
      "alex",
    ),
  );
  await seen();
  assert.ok(sync!.cloud.book().items[FILM].v);
  const incoming: SyncItems = {
    [FILM]: {
      at: Date.now() - 1000,
      v: { type: "movie", name: "Film", poster: "", position: 5580, duration: 6000 },
    },
  };
  const moments: Array<Record<string, string>> = [];
  const storage = Object.getPrototypeOf(localStorage) as Storage;
  const set = storage.setItem;
  storage.setItem = (name: string, text: string) => {
    set.call(localStorage, name, text);
    moments.push(disk());
  };
  try {
    await act(async () => {
      const { cloud } = sync!;
      merge(cloud.book(), cloud.lines, incoming, Date.now(), cloud.save);
      cloud.save(cloud.book());
    });
  } finally {
    storage.setItem = set;
  }
  assert.deepEqual(listLocalCw(false, "alex"), [], "counts as watched here");
  await close();
  assert.ok(moments.length > 2);
  for (const [n, left] of moments.entries()) {
    localStorage.clear();
    for (const [name, text] of Object.entries(left)) localStorage.setItem(name, text);
    close = await start();
    await seen();
    assert.ok(sync!.cloud.book().items[FILM].v, `told as taken off, moment ${n}`);
    await close();
  }
});

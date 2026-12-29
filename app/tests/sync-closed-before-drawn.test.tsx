// BUG 50: settings, channels and profiles are kept in React and reach the disk only once they are
// drawn. The sync's own book said before that they had arrived. Closed in between, the device took
// what it still had for a new choice, and told the others so.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { LinkSync } from "../src/views/big-picture/phone/use-link-sync.ts";
import type { GitHub } from "../src/lib/cloud/github.ts";
import type { SyncItems } from "../src/lib/tv-link/sync.ts";

const { useLinkSync } = await import("../src/views/big-picture/phone/use-link-sync.ts");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites.tsx");
const { look, merge } = await import("../src/lib/tv-link/sync.ts");
const { ROSTER_FILE } = await import("../src/lib/cloud/github.ts");
const { writeFile } = await import("../src/lib/cloud/document.ts");
const { cloudRound } = await import("../src/lib/cloud/round.ts");
const { emptyRoster, syncRoster } = await import("../src/lib/cloud/roster.ts");
const { loadRosterBook } = await import("../src/lib/cloud/roster-shelf.ts");
const { readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");

let sync: LinkSync | null = null;
function Sync() {
  sync = useLinkSync(true);
  return null;
}

/** Everything on disk at each moment that `key` was written, as a sudden end would leave it. */
function endsAt(key: (name: string) => boolean) {
  const moments: Array<Record<string, string>> = [];
  const storage = Object.getPrototypeOf(localStorage) as Storage;
  const set = storage.setItem;
  storage.setItem = (name: string, text: string) => {
    set.call(localStorage, name, text);
    if (!key(name)) return;
    const all: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++)
      all[localStorage.key(i)!] = localStorage.getItem(localStorage.key(i)!)!;
    moments.push(all);
  };
  return { moments, stop: () => void (storage.setItem = set) };
}

const start = () =>
  mount(
    <FavoritesProvider>
      <Sync />
    </FavoritesProvider>,
  );
const items = () => sync!.cloud.book().items;
const seen = () => {
  const { cloud } = sync!;
  look(cloud.book(), cloud.lines, Date.now());
  cloud.save(cloud.book());
};
const channel = { name: "News", logo: null, group: null, url: "", tvgId: null };

test("a device closed at any moment of a sync tells nothing of its own", async () => {
  twoPeople("Pier");
  let close = await start();
  await wait(50);
  await act(async () => seen());
  const setting = "pref|hideCinema";
  const before = items()[setting].v;
  assert.equal(typeof before, "boolean");
  const at = Date.now() - 1000;
  const incoming: SyncItems = {
    [setting]: { at, v: !before },
    "live.fav|made-up::1": { at, v: { ...channel, id: "made-up::1" } },
  };
  const ends = endsAt((name) => name === "harbor.tvlink.sync.v1.alex");
  await act(async () => {
    const { cloud } = sync!;
    merge(cloud.book(), cloud.lines, incoming, Date.now(), cloud.save);
    cloud.save(cloud.book());
  });
  ends.stop();
  await close();
  assert.ok(ends.moments.length >= 2);
  for (const [n, disk] of ends.moments.entries()) {
    localStorage.clear();
    for (const [name, text] of Object.entries(disk)) localStorage.setItem(name, text);
    close = await start();
    await wait(50);
    await act(async () => seen());
    for (const key of Object.keys(incoming)) {
      const { at: told = 0, v } = items()[key] ?? {};
      assert.ok(told <= at, `${key} is told as a choice made here, moment ${n}: ${String(v)}`);
    }
    await close();
  }
});

test("a device closed while a profile was changed by a sync doesn't change it back", async () => {
  twoPeople("Pier");
  const close = await start();
  try {
    await open("Alex");
    const opts = { now: Date.now() - 5000, activeId: "alex", newId: () => crypto.randomUUID() };
    // The other device: the same two people, with another name for the child since.
    const there = emptyRoster();
    syncRoster(there, readLocalRoster(), {}, opts);
    const renamed = readLocalRoster().map((one) =>
      one.id === "sam" ? { ...one, name: "Samuel" } : one,
    );
    const first = structuredClone(there.items);
    syncRoster(there, renamed, {}, { ...opts, now: Date.now() - 1000 });
    const text = (list: SyncItems) => writeFile({ rest: {}, items: list });
    let file = text(first);
    const github = {
      read: async () => ({ id: "g", files: new Map([[ROSTER_FILE, { text: file }]]) }),
      find: async () => "g",
      write: async () => true,
      create: async () => "g",
      today: (now: number) => now,
    } as unknown as GitHub;
    const round = () =>
      act(async () => {
        await cloudRound({
          github,
          token: "made-up",
          gist: "g",
          onGist: () => {},
          profile: null,
          activeId: () => "alex",
          now: () => Date.now(),
          newId: () => crypto.randomUUID(),
          wanted: () => true,
        });
      });
    await round();
    file = text(there.items);
    const ends = endsAt((name) => name === "harbor.github.roster.v1");
    await round();
    ends.stop();
    assert.ok(ends.moments.length > 0);
    assert.ok(Object.values(loadRosterBook().marks).some(({ name }) => name === "Samuel"));
    for (const disk of ends.moments) {
      const names = JSON.parse(disk[PROFILES_KEY]).profiles.map(
        (one: { name: string }) => one.name,
      );
      assert.deepEqual(names, ["Alex", "Samuel"]);
    }
  } finally {
    await close();
  }
});

// BUG 635: a choice from another device was noted as taken in before it was on this one. Closed in
// between, Pier told the old choice as a new one made here, and it went to every device.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, twoPeople, wait } from "./helpers/two-people.tsx";
import type { LinkSync } from "../src/views/big-picture/phone/use-link-sync.ts";
import type { SyncItems } from "../src/lib/tv-link/sync.ts";

const { useLinkSync } = await import("../src/views/big-picture/phone/use-link-sync.ts");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites.tsx");
const { look, merge } = await import("../src/lib/tv-link/sync.ts");
const { forgetLocalCw, saveLocalCw } = await import("../src/lib/local-cw.ts");
const { toggleWatchlist } = await import("../src/lib/watchlist.ts");

let sync: LinkSync | null = null;
function Sync() {
  sync = useLinkSync(true);
  return null;
}
const start = () =>
  mount(
    <FavoritesProvider>
      <Sync />
    </FavoritesProvider>,
  );
const lookNow = () =>
  act(async () => {
    const { cloud } = sync!;
    look(cloud.book(), cloud.lines, Date.now());
    cloud.save(cloud.book());
  });

const device = () => ({ ...localStorage }) as Record<string, string>;
const FILM = { id: "tt100", type: "movie", name: "Harbor Lights" } as const;
const place = (position: number) => ({
  type: "movie",
  name: FILM.name,
  poster: "",
  position,
  duration: 6000,
});

/** What the other device sends, by the name of what it is. */
const CHOICES: Record<string, (at: number) => SyncItems> = {
  "a setting": (at) => ({ "pref|skipIntro": { at, v: true } }),
  "a place": (at) => ({ "watch|tt100|tt100": { at, v: place(2000) } }),
  "a title taken off": (at) => ({ "watchlist|tt100": { at, v: null, h: 1 } }),
};

for (const [name, sent] of Object.entries(CHOICES))
  test(`closed at any moment while ${name} comes in, nothing old is told as new`, async () => {
    twoPeople("Pier", { autoSkipIntro: false });
    forgetLocalCw();
    let close = await start();
    await wait(50);
    await act(async () => {
      toggleWatchlist(FILM);
      const t = Date.now() - 60_000;
      saveLocalCw({ ...FILM, positionMs: 300_000, durationMs: 6_000_000, t }, "alex");
    });
    await lookNow();

    // What is on the device after each single write.
    const moments: Record<string, string>[] = [];
    const storage = Object.getPrototypeOf(localStorage) as Storage;
    const write = storage.setItem;
    storage.setItem = function (key: string, value: string) {
      write.call(this, key, value);
      moments.push(device());
    };
    const at = Date.now() + 5;
    const incoming = sent(at);
    const [key] = Object.keys(incoming);
    try {
      await act(async () => {
        const { cloud } = sync!;
        merge(cloud.book(), cloud.lines, incoming, Date.now(), cloud.save);
        cloud.save(cloud.book());
        moments.push(device());
      });
    } finally {
      storage.setItem = write;
      await close();
    }
    assert.ok(moments.length > 1);

    for (const [n, moment] of moments.entries()) {
      localStorage.clear();
      for (const [name, value] of Object.entries(moment)) localStorage.setItem(name, value);
      forgetLocalCw();
      close = await start();
      try {
        await wait(20);
        await lookNow();
        const held = sync!.cloud.book().items[key];
        const old = held && JSON.stringify(held.v) !== JSON.stringify(incoming[key].v);
        assert.ok(!old || held.at < at, `write ${n + 1} of ${moments.length}: ${held?.at} ${at}`);
      } finally {
        await close();
      }
    }
  });

test("closed at any moment while a new PIN comes in, the lock opens with it in the end", async () => {
  const secrets = await import("../src/lib/secret-store.ts");
  const pins = await import("../src/lib/profile-password.ts");
  const PIN = "harbor.pin.v1.alex";
  const VAULT = "harbor.tvlink.vault.v1.alex";
  await secrets.loadSecrets();
  twoPeople("Pier", {});
  secrets.setSecret(VAULT, null);
  const old = await pins.hashProfilePassword("1111");
  pins.rememberProfilePin("alex", "1111");
  const lockOf = () =>
    JSON.parse(localStorage.getItem("harbor.profiles.v1")!).profiles.find(
      (one: { id: string }) => one.id === "alex",
    ).passwordHash as string;
  const sealed = () => sync!.cloud.sealed!;
  const lookSealed = () =>
    act(async () => {
      const book = sealed().book();
      look(book, sealed().lines, Date.now());
      sealed().save(book);
    });
  /** The other device gives what this one doesn't say it has. */
  const give = (incoming: SyncItems) =>
    act(async () => {
      const book = sealed().book();
      merge(book, sealed().lines, incoming, Date.now(), sealed().save);
      sealed().save(book);
      moments.push(all());
      await new Promise((done) => setTimeout(done, 60));
    });
  type Moment = { local: Record<string, string>; pin: string | null; vault: string | null };
  const all = (): Moment => ({
    local: device(),
    pin: secrets.getSecret(PIN),
    vault: secrets.getSecret(VAULT),
  });
  const moments: Moment[] = [];

  let close = await start();
  await wait(1600);
  await act(async () => now.updateProfile("alex", { passwordHash: old }));
  await lookSealed();
  const incoming: SyncItems = { "key|pin": { at: Date.now() + 5, v: "2222" } };
  const storage = Object.getPrototypeOf(localStorage) as Storage;
  const write = storage.setItem;
  storage.setItem = function (key: string, value: string) {
    write.call(this, key, value);
    moments.push(all());
  };
  try {
    await give(incoming);
  } finally {
    storage.setItem = write;
    await close();
  }
  assert.equal(await pins.verifyProfilePassword("2222", lockOf()), true);

  // Giving it again notes more moments, which are not to be gone through as well.
  for (const [n, moment] of [...moments].entries()) {
    localStorage.clear();
    for (const [name, value] of Object.entries(moment.local)) localStorage.setItem(name, value);
    secrets.setSecret(PIN, moment.pin);
    secrets.setSecret(VAULT, moment.vault);
    close = await start();
    try {
      await wait(1600);
      await lookSealed();
      // Only what this one says it doesn't have comes again.
      if ((sealed().book().items["key|pin"]?.at ?? 0) < incoming["key|pin"].at)
        await give(incoming);
      const known = sealed().book().items["key|pin"];
      const opens = await pins.verifyProfilePassword("2222", lockOf());
      assert.ok(opens, `write ${n + 1} of ${moments.length}: ${JSON.stringify(known)}`);
      assert.equal(pins.rememberedProfilePin("alex"), "2222");
    } finally {
      await close();
    }
  }
});

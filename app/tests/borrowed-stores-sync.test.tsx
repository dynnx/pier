// A second person whose profile uses the first one's add-ons, keys and watchlist here, and has
// their own on another device. What they take off there must not go from the first one.
import assert from "node:assert/strict";
import test from "node:test";
import { mount, now, open, twoPeople, wait, act } from "./helpers/two-people.tsx";
import type { LinkSync } from "../src/views/big-picture/phone/use-link-sync.ts";

const { useLinkSync } = await import("../src/views/big-picture/phone/use-link-sync.ts");
const { FavoritesProvider } = await import("../src/lib/iptv/favorites.tsx");
const { look, merge } = await import("../src/lib/tv-link/sync.ts");
const { addonKey } = await import("../src/lib/tv-link/vault-lines.ts");
const { preparePlaylistKeys, playlistKeys } = await import("../src/lib/tv-link/playlist-key.ts");
const { readPlaylists, writePlaylists } = await import("../src/lib/iptv/playlists-store.ts");
const { useSettings } = await import("../src/lib/settings.tsx");
const { useEffect } = await import("react");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");

const URL_A = "https://addon.invalid/one/manifest.json";
const URL_B = "https://addon.invalid/two/manifest.json";
const addon = (id: string, transportUrl: string) => ({
  id,
  transportUrl,
  installedAt: 1,
  manifest: { id, name: id, version: "1", resources: [], types: [], catalogs: [] },
});
const FILM = { id: "tt100", type: "movie", name: "Harbor Lights", addedAt: 5 };

let sync: LinkSync | null = null;
let settings: ReturnType<typeof useSettings>["settings"];
function Sync() {
  sync = useLinkSync(true);
  const held = useSettings();
  settings = held.settings;
  // What profile-identity-sync does: the open profile's own copy goes into the settings.
  const hideContent = now.activeProfile?.hideContent;
  useEffect(() => {
    if (hideContent) held.update({ hideContent });
  }, [hideContent]);
  return null;
}

const addons = (id: string): string[] =>
  JSON.parse(localStorage.getItem(`harbor.installed-addons.${id}`) ?? "[]").map(
    (one: { transportUrl: string }) => one.transportUrl,
  );
const titles = (id: string) => localStorage.getItem(`harbor.watchlist.v1.${id}`) ?? "";

/** Sam shares everything with Alex, or has all of it to himself. */
async function start(shares: boolean) {
  twoPeople("Pier", { tmdbKey: "abcdefgh12345678" });
  const state = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
  Object.assign(state.profiles[1], {
    kid: null,
    shareStremioWith: shares ? "alex" : null,
    settingsLinked: shares,
  });
  localStorage.setItem(PROFILES_KEY, JSON.stringify(state));
  for (const id of ["alex", "sam"]) {
    localStorage.setItem(
      `harbor.installed-addons.${id}`,
      JSON.stringify([addon("one", URL_A), addon("two", URL_B)]),
    );
    localStorage.setItem(`harbor.watchlist.v1.${id}`, JSON.stringify([FILM]));
  }
  localStorage.setItem(
    "harbor.settings.sam",
    JSON.stringify({ accountProvider: "stremio", tmdbKey: "abcdefgh12345678" }),
  );
  writePlaylists([{ id: "p1", name: "Channels", url: "https://list.invalid/a.m3u" }]);
  await preparePlaylistKeys(readPlaylists());
  const close = await mount(
    <FavoritesProvider>
      <Sync />
    </FavoritesProvider>,
  );
  await wait(50);
  return close;
}

/** What the open profile's own file says since: all of it was taken off on another device. */
async function takenOff() {
  const { cloud } = sync!;
  const at = Date.now();
  const list = `live.list|${playlistKeys(readPlaylists())!.get("p1")}`;
  const gone = (keys: string[]) =>
    Object.fromEntries(keys.map((key) => [key, { at, v: null, h: 1 as const }]));
  await act(async () => {
    look(cloud.book(), cloud.lines, at - 1000);
    merge(cloud.book(), cloud.lines, gone([`watchlist|${FILM.id}`]), at);
    const { book, lines } = cloud.sealed;
    look(book(), lines, at - 1000);
    merge(book(), lines, gone([addonKey(URL_A), "key|tmdb", list]), at);
  });
  await wait(100);
}

test("what somebody took off elsewhere stays for the one whose stores they use here", async () => {
  const close = await start(true);
  try {
    await open("Sam");
    await takenOff();
    assert.deepEqual(addons("alex"), [URL_A, URL_B]);
    assert.match(titles("alex"), /tt100/);
    assert.equal(settings.tmdbKey, "abcdefgh12345678");
    assert.equal(readPlaylists().length, 1);

    // Nor does it come back for them where they took it off.
    const { book, lines } = sync!.cloud.sealed;
    look(book(), lines, Date.now() + 1000);
    assert.equal(book().items[addonKey(URL_A)].v, null);
    assert.equal(sync!.cloud.book().items[`watchlist|${FILM.id}`].v, null);
  } finally {
    await close();
  }
});

test("with stores of their own it is taken off", async () => {
  const close = await start(false);
  try {
    await open("Sam");
    await takenOff();
    assert.deepEqual([addons("sam"), addons("alex")], [[URL_B], [URL_A, URL_B]]);
    assert.doesNotMatch(titles("sam"), /tt100/);
    assert.equal(settings.tmdbKey, "");
  } finally {
    await close();
  }
});

test("and so it is for the first one, whoever shares with them", async () => {
  const close = await start(true);
  try {
    assert.equal(now.activeProfile?.name, "Alex");
    await takenOff();
    assert.deepEqual(addons("alex"), [URL_B]);
    assert.doesNotMatch(titles("alex"), /tt100/);
    assert.equal(settings.tmdbKey, "");
    assert.equal(readPlaylists().length, 0);
  } finally {
    await close();
  }
});

for (const shares of [true, false])
  test(`Hide anime from elsewhere ${shares ? "stays out of the settings of the first one" : "arrives with settings of their own"}`, async () => {
    const close = await start(shares);
    try {
      await open("Sam");
      const { cloud } = sync!;
      const at = Date.now();
      const v = { ...settings.hideContent, anime: true };
      await act(async () => {
        now.updateProfile("sam", { hideContent: { ...settings.hideContent, anime: false } });
      });
      await wait(50);
      await act(async () => {
        look(cloud.book(), cloud.lines, at - 1000);
        merge(cloud.book(), cloud.lines, { "set|web|hideContent": { at, v } }, at);
      });
      await wait(100);
      assert.equal(settings.hideContent.anime, !shares);
    } finally {
      await close();
    }
  });

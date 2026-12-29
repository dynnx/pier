import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { useLocalDay } from "@/hooks/use-local-day";
import {
  ADDON_LIST_SAVED,
  installFromUrl,
  changeOwnAddons,
  type InstalledAddon,
  loadDisabledAddons,
  ownAddonsGone,
  ownAddonsTurned,
  readOwnAddons,
  loadInstalled,
  setAddonEnabled,
  uninstallAddon,
} from "@/lib/addon-store";
import { loadWholeOrder, readOrder, saveWholeOrder } from "@/lib/addons-store/whole-order";
import { inInstalledOrder, saveOrderOnDevice } from "@/lib/addons-store/installed-order";
import { readActiveStremioAuthKey } from "@/lib/auth";
import { subscribeTrackerSessions, trackerSessions } from "@/lib/cloud/tracker-sessions";
import { putList, readLists, subscribeLists } from "@/lib/custom-lists";
import { listEBookSources, removeEBookSource, saveEBookOwnServer } from "@/lib/ebook/sources";
import { isFestiveSeason } from "@/lib/festive";
import { useFavorites, type StoredFavorite } from "@/lib/iptv/favorites";
import { ownChannelLine } from "@/lib/own-channels/channel-lines";
import { subscribeOwnChannels } from "@/lib/own-channels/store";
import { readGroupPrefs, setGroupPrefs, subscribeGroupPrefs } from "@/lib/iptv/group-order";
import { newPlaylistId } from "@/lib/iptv/playlist-entry";
import { readPlaylists, usePlaylists, writePlaylists } from "@/lib/iptv/playlists-store";
import { rosterProfileIds } from "@/lib/stremio-session";
import { purgePlaylistState } from "@/lib/iptv/source-cleanup";
import { getCachedPlaylist, subscribePlaylists as subscribeChannels } from "@/lib/iptv/store";
import { clearLocalCw, listOwnLocalCw, saveSyncedCw, subscribeLocalCw } from "@/lib/local-cw";
import { listMangaSources, removeMangaSource, saveOwnMangaSource } from "@/lib/manga/sources";
import { signInToAudiobookshelf } from "@/lib/own-servers/audiobookshelf";
import { planServers, serverKey, type SharedServer } from "@/lib/own-servers/link";
import {
  ownServer,
  ownServerFromDraft,
  ownServerId,
  ownServerSecretsMissing,
  removeOwnServer,
  saveOwnServer,
  sharedOwnServers,
  subscribeOwnServers,
  type OwnServer,
} from "@/lib/own-servers/store";
import {
  getMangaReadingPrefs,
  setMangaReadingPrefs,
  subscribeMangaReadingPrefs,
} from "@/lib/manga/reading-prefs";
import {
  rememberedProfilePin,
  rememberProfilePin,
  hashProfilePassword,
} from "@/lib/profile-password";
import { isAndroidTv } from "@/lib/platform";
import { useProfiles, type Profile } from "@/lib/profiles";
import { readRemotePlayback } from "@/lib/remote/session";
import { saveResumeMs } from "@/lib/resume";
import { useSettings, type Settings } from "@/lib/settings";
import {
  readFollowedEsportsTeams,
  subscribeFollowedEsportsTeams,
  toggleFollowedEsportsTeam,
} from "@/lib/sports/esports-followed-teams";
import {
  leagueOf,
  readFavourites,
  subscribeFavourites,
  writeFavourites,
} from "@/lib/sports/favourites";
import { readLiveAlerts, subscribeLiveAlerts, toggleLiveAlert } from "@/lib/sports/live-alerts";
import { getSecret, setSecret, subscribeSecretsSettled } from "@/lib/secret-store";
import { isRosterHeld } from "@/lib/restored-roster";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import { linkDevices, updateLinkDevice } from "@/lib/tv-link/devices";
import { borrows } from "@/lib/tv-link/borrowed";
import { inTurn } from "@/lib/tv-link/in-turn";
import { keyLost } from "@/lib/settings/profile-store";
import { playlistKeys, preparePlaylistKeys } from "@/lib/tv-link/playlist-key";
import { activeProfileId, isNuvioProviderActive, stremioProfileId } from "@/lib/active-profile-id";
import { myLanguagesLine } from "@/lib/my-languages/lines";
import { changedSettings } from "@/lib/my-languages/setting";
import {
  christmasLine,
  openTitlesLines,
  recapLine,
  settingsLine,
  voiceLine,
} from "@/lib/cloud/settings-lines";
import { homeLines } from "@/lib/cloud/home-extra";
import { homeLine, readHomeCarry, saveHomeCarry, type HomeHost } from "@/lib/cloud/home-layout";
import {
  look,
  one,
  readBook,
  syncAnswer,
  type Json,
  type SyncBook,
  type SyncItems,
} from "@/lib/tv-link/sync";
import { syncLines, type SyncStores } from "@/lib/tv-link/sync-lines";
import { takenOffHere } from "@/lib/tv-link/taken-off-here";
import { extensionLine } from "@/lib/tv-link/extension-lines";
import { createExtensionStore } from "@/lib/tv-link/extension-store";
import { createThemeHost } from "@/lib/tv-link/theme-host";
import { LinkVault } from "@/lib/tv-link/vault";
import { ofThisStorage } from "@/lib/tv-link/vault-book";
import { ADDON_PREFIX, addonKey, vaultLines, type SealedAddon } from "@/lib/tv-link/vault-lines";
import { answer, refuse, type LinkAnswer, type LinkDevice } from "@/lib/tv-link/types";
import {
  placeInOwnWatchlist,
  placeSyncedWatchlist,
  readLocalEntries,
  readOwnWatchlist,
  subscribeWatchlist,
} from "@/lib/watchlist";
import { chooseSublingPairs } from "@/lib/subling/host";
import {
  adoptSharedSubling,
  bookOfAnotherSignIn,
  sharedSublingSignIn,
  sublingOfAnother,
  subscribeSublingSignIn,
} from "@/lib/subling/account";
import { sublingLanguages, sublingPairs, subscribeSublingLanguages } from "@/lib/subling/languages";

const BOOK_KEY = "harbor.tvlink.sync.v1.";
const VAULT_BOOK_KEY = "harbor.tvlink.vault.v1.";
const SUBLING_KEY = "key|subling";
const LOOK_AFTER_MS = 400;
const PROFILE_SETTLES_MS = 1500;
const THEME_PAINTS_MS = 1200;
const ADDON_TRY_AGAIN_MS = 600_000;
const SERVER_TRY_AGAIN_MS = 600_000;
/** A download that never ends must not keep the addons from the sync. */
const PLACING_MAX_MS = 60_000;
// Stremio's own addons come with every app and are never someone's choice to pass on.
const BUILT_IN_ADDONS = new Set([
  "com.linvo.cinemeta",
  "org.stremio.local",
  "org.stremio.opensubtitlesv3",
]);
const BUILT_IN_HOSTS = ["v3-cinemeta.strem.io", "opensubtitles-v3.strem.io", "127.0.0.1:11470"];
const builtInUrl = (url: string): boolean => BUILT_IN_HOSTS.some((host) => url.includes(host));
const builtIn = (addon: InstalledAddon): boolean =>
  BUILT_IN_ADDONS.has(addon.id) || builtInUrl(addon.transportUrl);
/** One addon under two spellings of its address, as the iPhone tells them apart too. */
const sameAddress = (url: string): string =>
  url
    .toLowerCase()
    .replace(/^stremio:\/\//, "https://")
    .replace(/\/manifest\.json$/, "")
    .replace(/\/+$/, "");
const findInstalled = (key: string, url?: string): InstalledAddon | undefined => {
  const installed = loadInstalled();
  const address = url === undefined ? null : sameAddress(url);
  return (
    installed.find((addon) => addonKey(addon.transportUrl) === key) ??
    (address === null
      ? undefined
      : installed.find((addon) => sameAddress(addon.transportUrl) === address))
  );
};

/** Keeps the choices made here in step with paired iPhones, and with GitHub. Once in the app. */
export function useLinkSync(open: boolean) {
  const { activeId, activeProfile, updateProfile } = useProfiles();
  const { settings, update } = useSettings();
  const favorites = useFavorites();
  const playlists = usePlaylists();
  const today = useLocalDay(settings.festivePalette);
  const festive = settings.festivePalette && isFestiveSeason(today);
  const pid = activeId ?? "default";

  // Settings and favorites live in React state, which a sync changes faster than it renders.
  const held = useRef({ settings, favorites: new Map(favorites.items) });
  held.current.settings = settings;
  held.current.favorites = new Map(favorites.items);
  // A profile's settings arrive a moment after the profile itself. Looking in between would
  // take the last profile's choices for this one's.
  const since = useRef({ pid, at: Date.now() });
  if (since.current.pid !== pid) since.current = { pid, at: Date.now() };
  const live = useRef({
    update,
    toggle: favorites.toggle,
    removeForSource: favorites.removeForSource,
    pid,
    open,
    profile: activeProfile,
    updateProfile,
  });
  live.current = {
    update,
    toggle: favorites.toggle,
    removeForSource: favorites.removeForSource,
    pid,
    open,
    profile: activeProfile,
    updateProfile,
  };

  // React writes these to the device with its next render. The sync's own record waits for that:
  // were Pier closed in between, the old value would count as a new choice made here.
  const drawn = useRef<Array<() => void>>([]);
  const draw = (change?: () => void) => {
    if (change && drawn.current.push(change) === 1) queueMicrotask(() => draw());
    if (change || drawn.current.length === 0) return;
    const changes = drawn.current.splice(0);
    flushSync(() => changes.forEach((run) => run()));
  };

  const sync = useRef<ReturnType<typeof createLinkSync> | null>(null);
  sync.current ??= createLinkSync({
    pid: () => live.current.pid,
    open: () => live.current.open,
    settled: () => Date.now() - since.current.at > PROFILE_SETTLES_MS,
    settings: () => held.current.settings,
    update: (patch) => {
      held.current.settings = changedSettings(held.current.settings, patch);
      draw(() => live.current.update(patch));
    },
    favorites: () => held.current.favorites.values(),
    toggleFavorite: (channel) => {
      const next = held.current.favorites;
      if (!next.delete(channel.id))
        next.set(channel.id, {
          id: channel.id,
          name: channel.name,
          logo: channel.logo,
          group: channel.group,
          url: channel.url,
          tvgId: channel.tvgId,
          sourceId: channel.id.split("::")[0],
        });
      draw(() => live.current.toggle(channel));
    },
    removeFavorites: (sourceId) => draw(() => live.current.removeForSource(sourceId)),
    profile: () => live.current.profile,
    updateProfile: (id, patch) => draw(() => live.current.updateProfile(id, patch)),
    placed: () => draw(),
  });

  useEffect(() => {
    void preparePlaylistKeys(playlists).then(() => sync.current?.changed());
  }, [playlists]);
  useEffect(
    () => sync.current?.changed(),
    [
      settings,
      favorites.items,
      pid,
      open,
      activeProfile?.passwordHash,
      activeProfile?.shareStremioWith,
    ],
  );
  useEffect(() => sync.current?.themes.prepare(), [settings.theme]);
  useEffect(() => {
    // The theme's own CSS is put in after the colours are.
    const id = window.setTimeout(() => {
      sync.current?.themes.note(held.current.settings, festive);
      sync.current?.changed();
    }, THEME_PAINTS_MS);
    return () => window.clearTimeout(id);
  }, [settings.theme, festive]);
  useEffect(() => {
    const id = window.setTimeout(() => sync.current?.changed(), PROFILE_SETTLES_MS + 100);
    return () => window.clearTimeout(id);
  }, [pid]);
  useEffect(() => sync.current?.listen(), []);
  return sync.current;
}

export type LinkSync = ReturnType<typeof createLinkSync>;

type Live = Pick<SyncStores, "update" | "toggleFavorite"> & {
  pid: () => string;
  open: () => boolean;
  settled: () => boolean;
  removeFavorites: (sourceId: string) => void;
  settings: () => Settings;
  favorites: () => Iterable<StoredFavorite>;
  profile: () => Profile | null;
  updateProfile: (
    id: string,
    patch: Partial<Pick<Profile, "passwordHash" | "hideContent">>,
  ) => void;
  /** Writes what was changed with the four above to the device now. */
  placed: () => void;
};

function createLinkSync(live: Live) {
  const update: Live["update"] = (patch) => {
    if (!borrows("settings")) live.update(patch);
  };
  const themes = createThemeHost({
    settings: live.settings,
    update,
    changed: () => changed(),
  });
  const ownLines = syncLines({
    ...live,
    update,
    sports: readFavourites,
    saveSports: writeFavourites,
    league: leagueOf,
    esports: readFollowedEsportsTeams,
    toggleEsports: toggleFollowedEsportsTeam,
    twitch: () => readLiveAlerts().followed,
    toggleTwitch: toggleLiveAlert,
    manga: getMangaReadingPrefs,
    saveManga: setMangaReadingPrefs,
    playlists: () => playlistKeys(readPlaylists()),
    channels: (id) => getCachedPlaylist(id)?.channels ?? [],
    groups: readGroupPrefs,
    saveGroups: setGroupPrefs,
    lists: readLists,
    putList,
    // With the account of somebody else here, only what is on this person's own list.
    watchlist: () => (borrows("account") ? readOwnWatchlist(live.pid()) : readLocalEntries()),
    fillWatchlist: () => borrows("account"),
    // Only on this device: the one it was changed on tells the services itself.
    setWatchlist: (...given) => {
      const [entry, on, at = 0] = given;
      if (borrows("account")) placeInOwnWatchlist(live.pid(), entry, on, at);
      else placeSyncedWatchlist(...given);
    },
    heardWatchlist: (...given) => {
      if (borrows("account")) placeInOwnWatchlist(live.pid(), ...given);
    },
    // With the account of somebody else here, only what this person watched themselves.
    watching: () => listOwnLocalCw(borrows("account") || undefined, live.pid()),
    saveWatching: (entry) => {
      saveSyncedCw(entry, live.pid(), !borrows("account"));
      saveResumeMs(
        entry.id,
        entry.positionMs,
        entry.season,
        entry.episode,
        undefined,
        entry.positionMs / entry.durationMs,
        undefined,
        live.pid(),
        // Watched when the other device says, so a later dismissal here still holds.
        entry.t,
        false,
      );
    },
    clearWatching: (id, at) => clearLocalCw(id, live.pid(), { at, own: borrows("account") }),
    takenOff: takenOffHere(live.pid),
    playing: () => readRemotePlayback()?.src?.meta.id ?? null,
    subling: () => ({ languages: sublingLanguages(), pairs: sublingPairs() }),
    saveSubling: (languages, pairs) => void chooseSublingPairs(languages, pairs),
  });

  // A profile that never used the switches has no copy: then the settings alone count. The copy
  // of the open profile goes into the settings at once, so it stays too while those are borrowed.
  const keepHidden = (hideContent: Settings["hideContent"]) => {
    const profile = live.profile();
    if (profile?.hideContent && !isNuvioProviderActive() && !borrows("settings"))
      live.updateProfile(profile.id, { hideContent });
  };
  const lines = [
    ...ownLines,
    ...themes.lines,
    settingsLine(live.settings, update, keepHidden),
    myLanguagesLine(live.settings, update),
    christmasLine(live.settings, update),
    recapLine(live.settings, update),
    voiceLine(live.settings, update),
    ...openTitlesLines(live.settings, update),
    ownChannelLine,
  ];

  const shelf = bookShelf(
    live.pid,
    (pid) => {
      try {
        return localStorage.getItem(BOOK_KEY + pid);
      } catch {
        return null;
      }
    },
    (pid, text) => void setItemWithRecovery(BOOK_KEY + pid, text),
    live.placed,
  );
  // Holds no login, only what tells whether one has changed. Still nobody else's business.
  const vaultStore = bookShelf(
    live.pid,
    (pid) => getSecret(VAULT_BOOK_KEY + pid),
    (pid, text) => setSecret(VAULT_BOOK_KEY + pid, text),
    live.placed,
    (book) => ofThisStorage(book, sealedLines),
  );
  const vaultShelf = {
    ...vaultStore,
    book: (): SyncBook => {
      const book = vaultStore.book();
      if (bookOfAnotherSignIn(live.pid())) forgetLine(book, SUBLING_KEY);
      // Now with somebody else's add-ons, or no longer: nobody took off the ones of before.
      if (activeProfileId() === live.pid() && !isNuvioProviderActive()) {
        const owner = stremioProfileId();
        if ((book.store?.[ADDON_PREFIX] ?? owner) !== owner) forgetLine(book, ADDON_PREFIX);
        book.store = { ...book.store, [ADDON_PREFIX]: owner };
      }
      return book;
    },
  };

  let secretsReady = false;
  const addons = createAddonPlacer(live, () => changed());
  const servers = createServerPlacer(() => changed());
  let pins = 0;
  /** The profile whose PIN from another device was set last since Pier opened. */
  let pinPlaced: string | null = null;
  const extensions = createExtensionStore(live.pid, () => changed());
  // How Home is arranged, the same on every Harbor; addon rows ride along, so it travels sealed.
  const homeHost: HomeHost = {
    settings: live.settings,
    update,
    addons: () => (isNuvioProviderActive() ? null : loadInstalled()),
    carry: () => readHomeCarry(live.pid()),
    saveCarry: (carry) => saveHomeCarry(live.pid(), carry),
  };
  // PARITY-DRIFT: the Mac sends Home as several lines (homeLines), the Google TV app as one (homeLine)
  const homeRows = isAndroidTv() ? [homeLine(homeHost)] : homeLines(homeHost);
  const sealedLines = vaultLines({
    addons: () => {
      if (!borrows("account")) return addons.read();
      // The ones here are the other one's. This person's own are told if their devices don't have
      // them yet, or took them off before they were put on here. The rest stays as it was agreed.
      return addons.readOwn(vaultShelf.book().items);
    },
    addonsBorrowed: () => borrows("account"),
    addonsGone: () => ownAddonsGone(live.pid()),
    placeAddons: (changes, agreed, at) => {
      if (borrows("account")) addons.placeOwn(changes, at);
      else addons.place(changes, agreed);
    },
    addonMissing: addons.missing,
    sessions: trackerSessions(live.pid, () => Boolean(live.profile()?.shareStremioWith)),
    subling: { get: sharedSublingSignIn, set: adoptSharedSubling },
    pin: () => {
      const profile = live.profile();
      if (!profile || profile.id !== live.pid() || profile.id.startsWith("nuvio-"))
        return undefined;
      return profile.passwordHash ? (rememberedProfilePin(profile.id) ?? undefined) : null;
    },
    setPin: (pin) => {
      pins += 1;
      const id = live.pid();
      void placePin(live, pin)
        .then((done) => {
          if (done) pinPlaced = id;
        })
        .catch(() => undefined)
        .finally(() => {
          pins -= 1;
          changed();
        });
    },
    pinBusy: () => pins > 0,
    // One that was set and is another by now was changed here.
    pinUnplaced: () => (pinPlaced === live.pid() ? "done" : "again"),
    servers: () => (servers.busy() ? null : sharedOwnServers()),
    serversAway: ownServerSecretsMissing,
    placeServers: (changes) => {
      const wanted = borrows("device") ? added(changes) : changes;
      if (Object.keys(wanted).length > 0) servers.place(wanted);
    },
    serverUnplaced: servers.unplaced,
    ready: () => secretsReady,
    settings: live.settings,
    update,
    playlists: readPlaylists,
    playlistKeys: () => playlistKeys(readPlaylists()),
    keyLost,
    addPlaylist: (build) => {
      const list = build(newPlaylistId());
      const lists = readPlaylists();
      const known = lists.some(({ id }) => id === list.id);
      writePlaylists(
        known ? lists.map((held) => (held.id === list.id ? list : held)) : [...lists, list],
      );
      if (!known && !live.settings().showPlaylistsTab) live.update({ showPlaylistsTab: true });
    },
    removePlaylist: (id) => {
      if (borrows("device")) return;
      writePlaylists(readPlaylists().filter((list) => list.id !== id));
      purgePlaylistState(id, live.removeFavorites);
    },
  }).concat(
    ...homeRows,
    extensionLine(extensions),
    // The order of everything installed, exactly as the other device has it. Older versions keep
    // the line without reading it.
    one(
      "key|addon-order",
      [],
      () => loadWholeOrder(live.pid()),
      (value) => saveWholeOrder(readOrder(value) ?? [], live.pid()),
    ),
  );
  const vault = new LinkVault();

  // Nothing is written down for a profile until a phone keeps in sync with it. After a restore
  // nothing is, until Pier starts again: a phone's change would be noted as here, and isn't kept.
  const settled = (): boolean => live.settled() && !isRosterHeld();
  const steady = (): boolean => live.open() && settled();
  let timer = 0;
  const watchers = new Set<() => void>();
  const tell = (): void => watchers.forEach((notify) => notify());
  const changed = (): void => {
    if (timer || !steady()) return;
    timer = window.setTimeout(() => {
      timer = 0;
      if (!steady()) return;
      for (const [held, table] of [
        [shelf, lines],
        [vaultShelf, sealedLines],
      ] as const) {
        const book = held.book();
        if (book.lines.length === 0 || !look(book, table, Date.now())) continue;
        held.save(book);
        tell();
      }
    }, LOOK_AFTER_MS);
  };

  const refused = (device: LinkDevice): LinkAnswer | null => {
    // A phone belongs to the profile it was paired with, or else the first it synced with.
    if (device.profile && device.profile !== live.pid())
      return isDeleted(device.profile, live.pid())
        ? // Someone here has to let it in again: these are another person's lists and keys.
          refuse(401, "pair")
        : refuse(409, "profile", "Another profile is open there.");
    return settled() ? null : refuse(503, "busy");
  };
  const noteSynced = (device: LinkDevice, given: LinkAnswer): LinkAnswer => {
    if (given.status === 200 && linkDevices().some(({ id }) => id === device.id))
      updateLinkDevice(device.id, {
        profile: live.pid(),
        syncedAt: Date.now(),
      });
    return given;
  };

  return {
    changed,
    themes,
    /** The same book, for keeping it on GitHub as well. */
    cloud: {
      pid: live.pid,
      // With Nuvio the profiles on screen are its own, not the ones in the sync file.
      steady: () => steady() && !isNuvioProviderActive(),
      lines,
      book: shelf.book,
      save: shelf.save,
      // Keys and sign-ins, kept on GitHub only inside a box locked with the sync passphrase.
      sealed: {
        ready: () => secretsReady && !live.profile()?.kid,
        lines: sealedLines,
        book: vaultShelf.book,
        save: vaultShelf.save,
      },
      subscribe: (notify: () => void) => {
        watchers.add(notify);
        return () => void watchers.delete(notify);
      },
    },
    listen: () => {
      let settling = 0;
      const stops = [
        ...themes.listen(),
        // Settings take the stored keys up a render after they have been read.
        subscribeSecretsSettled(() => {
          settling = window.setTimeout(() => {
            secretsReady = true;
            changed();
          }, PROFILE_SETTLES_MS);
        }),
        () => window.clearTimeout(settling),
        subscribeFavourites(changed),
        subscribeFollowedEsportsTeams(changed),
        subscribeLiveAlerts(changed),
        subscribeMangaReadingPrefs(changed),
        subscribeGroupPrefs(changed),
        subscribeChannels(changed),
        subscribeLists(changed),
        subscribeOwnChannels(changed),
        subscribeWatchlist(changed),
        subscribeLocalCw(changed),
        subscribeSublingLanguages(changed),
        subscribeTrackerSessions(changed),
        subscribeSublingSignIn(changed),
        subscribeOwnServers(changed),
        extensions.listen(),
        (() => {
          window.addEventListener(ADDON_LIST_SAVED, changed);
          return () => window.removeEventListener(ADDON_LIST_SAVED, changed);
        })(),
      ];
      return () => {
        window.clearTimeout(timer);
        timer = 0;
        for (const stop of stops) stop();
      };
    },
    answer: (body: Record<string, unknown>, device: LinkDevice): LinkAnswer =>
      refused(device) ??
      noteSynced(
        device,
        syncAnswer(
          {
            book: shelf.book(),
            lines,
            save: (book) => {
              shelf.save(book);
              tell();
            },
            stremio: readActiveStremioAuthKey() !== null,
            peer: device.id,
          },
          body,
          Date.now(),
        ),
      ),
    vault: {
      offer: (device: LinkDevice) => vault.offer(device.id),
      answer: async (
        body: Record<string, unknown>,
        device: LinkDevice,
        token: string,
      ): Promise<LinkAnswer> => {
        const pid = live.pid();
        const opened = await vault.take(device.id, device.key ?? "", token, body);
        if (!opened) return refuse(403, "sealed");
        await preparePlaylistKeys(readPlaylists());
        // Opening it takes a moment, in which someone may have switched profile.
        const closed =
          refused(device) ?? (live.pid() === pid && secretsReady ? null : refuse(503, "busy"));
        if (closed) return closed;
        let inside: Record<string, unknown>;
        try {
          inside = JSON.parse(opened.text) as Record<string, unknown>;
        } catch {
          return refuse(400, "bad-json");
        }
        // A phone of someone who has signed out here must not bring their Subling back.
        const items = inside.items as SyncItems | undefined;
        if (sublingOfAnother(items?.[SUBLING_KEY]?.v)) delete items![SUBLING_KEY];
        const current = linkDevices().find(({ id }) => id === device.id);
        if (!current) return refuse(401, "pair");
        const given = syncAnswer(
          {
            book: vaultShelf.book(),
            lines: sealedLines,
            save: vaultShelf.save,
            stremio: false,
            secret: true,
            first: current.met !== true,
            gives: current.gives === true,
          },
          inside,
          Date.now(),
        );
        if (given.status !== 200) return given;
        if (!current.met) updateLinkDevice(device.id, { met: true });
        return answer(await opened.box.seal("answer", JSON.stringify(given.body)));
      },
    },
  };
}

/**
 * Sets the PIN another device has for this profile; each app keeps only its own hash of it. False
 * when it could not, as this profile is not the one that is open any more.
 */
async function placePin(live: Live, pin: string | null): Promise<boolean> {
  const profile = live.profile();
  if (!profile || profile.id !== live.pid() || profile.id.startsWith("nuvio-")) return false;
  if (pin === null) {
    if (!profile.passwordHash) return true;
    rememberProfilePin(profile.id, null);
    live.updateProfile(profile.id, { passwordHash: null });
    return true;
  }
  if (profile.passwordHash && rememberedProfilePin(profile.id) === pin) return true;
  const hash = await hashProfilePassword(pin);
  if (live.profile()?.id !== profile.id) return false;
  // The lock first: closed in between, the PIN kept as typed is still the old one, so the new one is
  // asked for again. The other way round it would seem to be here while the old one opens the lock.
  live.updateProfile(profile.id, { passwordHash: hash });
  live.placed();
  rememberProfilePin(profile.id, pin);
  return true;
}

/** Builds the server another device has, signing in to it here when it gave a password. */
async function serverFrom(
  shared: SharedServer,
  id: string | undefined,
): Promise<{ server: OwnServer; secret: string | null; addressKey?: string }> {
  const { kind, name, address, username, password, key, usesKey } = shared;
  if (kind === "opds") {
    // The feed address can hold the reader's key, which is kept with the secrets.
    const auth = username ? "password" : "none";
    return ownServerFromDraft({ kind, name, address, auth, username, secret: password }, id);
  }
  const base = { kind, name, baseUrl: address };
  if (kind === "audiobookshelf" && !usesKey && !key) {
    const secret = await signInToAudiobookshelf(address, username, password);
    return {
      server: {
        ...base,
        id: id ?? ownServerId(kind, address, username),
        auth: "key",
      },
      secret,
    };
  }
  // A Kavita password is swapped for a key once, and that key is what another device sends.
  if (usesKey || key)
    return {
      server: { ...base, id: id ?? ownServerId(kind, address), auth: "key" },
      secret: key,
    };
  return {
    server: {
      ...base,
      id: id ?? ownServerId(kind, address, username),
      auth: "password",
      username,
    },
    secret: password,
  };
}

/**
 * Adds, changes and removes own servers as another device has them. A sign-in takes a fetch, so
 * changes wait their turn. A new library server goes in both the Manga and the eBook list, the way
 * one added here by hand does. One that can't be reached is tried again after a while.
 */
function createServerPlacer(changed: () => void) {
  /** By key, when it last failed; 0 for one that didn't. Nothing yet for one not tried since the start. */
  const tried = new Map<string, number>();
  let busy = false;
  let timer = 0;

  const placeOne = async (changes: Record<string, Json>): Promise<void> => {
    const plan = planServers(changes, sharedOwnServers());
    for (const id of plan.remove) {
      if (listMangaSources().some((source) => source.id === id)) await removeMangaSource(id);
      if (listEBookSources().some((source) => source.id === id)) removeEBookSource(id);
      removeOwnServer(id);
    }
    for (const { shared, id } of plan.save) {
      let built: Awaited<ReturnType<typeof serverFrom>>;
      try {
        built = await serverFrom(shared, id);
      } catch {
        tried.set(serverKey(shared), Date.now());
        window.clearTimeout(timer);
        timer = window.setTimeout(changed, SERVER_TRY_AGAIN_MS + 1000);
        continue;
      }
      const known = !!ownServer(built.server.id);
      const { username, password, key, usesKey } = shared;
      saveOwnServer(built.server, built.secret, built.addressKey, {
        username,
        password,
        key,
        usesKey,
      });
      if (built.server.kind === "audiobookshelf") continue;
      if (!known || listMangaSources().some((source) => source.id === built.server.id))
        saveOwnMangaSource(built.server);
      if (!known || listEBookSources().some((source) => source.id === built.server.id))
        saveEBookOwnServer(built.server);
    }
  };
  const add = inTurn(placeOne, () => {
    busy = false;
    changed();
  });
  return {
    busy: () => busy,
    place: (changes: Record<string, Json>): void => {
      for (const key of Object.keys(changes)) tried.set(key, 0);
      busy = true;
      add(changes);
    },
    unplaced: (key: string): "wait" | "again" | "done" => {
      const failed = tried.get(key);
      if (failed === 0) return "done";
      return failed && Date.now() - failed < SERVER_TRY_AGAIN_MS ? "wait" : "again";
    },
  };
}

/**
 * Installs, removes, orders and turns off addons as another device has them. Installing takes a
 * fetch, so changes wait their turn; one that fails is tried again after a while.
 */
function createAddonPlacer(live: Live, changed: () => void) {
  const failed = new Map<string, number>();
  /** What is here under another address than it came with: that address, and what was placed. */
  const elsewhere = new Map<string, { url: string; value: string }>();
  const isElsewhere = (key: string): boolean => {
    const at = elsewhere.get(key)?.url;
    return !!at && loadInstalled().some((addon) => addon.transportUrl === at);
  };
  let since = 0;
  /** The place every addon has for all devices, the ones that can't be reached here included. */
  let agreed: Record<string, Json> = {};
  const agreedPlace = (url: string): number | null => {
    const moved = [...elsewhere].find(([, held]) => held.url === url)?.[0];
    const value = agreed[moved ?? addonKey(url)];
    const n = value && typeof value === "object" && !Array.isArray(value) ? value.n : null;
    return typeof n === "number" ? n : null;
  };

  const read = (): SealedAddon[] | null => {
    if (isNuvioProviderActive() || Date.now() - since < PLACING_MAX_MS) return null;
    const disabled = loadDisabledAddons();
    return inInstalledOrder(loadInstalled())
      .filter((addon) => !builtIn(addon))
      .map((addon) => ({
        url: addon.transportUrl,
        off: disabled.has(addon.transportUrl),
      }));
  };

  /** With somebody else's add-ons here: what is on this person's own list and not told yet. */
  const readOwn = (items: SyncItems): SealedAddon[] | null => {
    const own = isNuvioProviderActive() ? null : readOwnAddons(live.pid());
    if (!own) return null;
    const disabled = loadDisabledAddons(live.pid());
    const places = Object.entries(items).flatMap(([key, { v }]) =>
      key.startsWith(ADDON_PREFIX) && v && typeof v === "object" && !Array.isArray(v)
        ? [Number(v.n) || 0]
        : [],
    );
    const next = Math.max(-1, ...places) + 1;
    const turned = ownAddonsTurned(live.pid());
    let added = 0;
    return own.flatMap((addon): SealedAddon[] => {
      const url = addon.transportUrl;
      const told = items[addonKey(url)];
      if (builtIn(addon)) return [];
      if (!told || (told.v === null && addon.installedAt > told.at))
        return [{ url, off: disabled.has(url), n: next + added++ }];
      // Turned on or off here since.
      const { v } = told;
      if (!v || typeof v !== "object" || Array.isArray(v)) return [];
      if ((turned[addonKey(url)] ?? 0) <= told.at) return [];
      return [{ url, off: disabled.has(url), n: Number(v.n) || 0 }];
    });
  };

  /** With somebody else's add-ons here: what this person's own devices took off, on or off. */
  const placeOwn = (changes: Record<string, Json>, at: Record<string, number> = {}): void => {
    if (isNuvioProviderActive()) return;
    const changed = (addon: InstalledAddon): Json | undefined =>
      builtIn(addon) ? undefined : changes[addonKey(addon.transportUrl)];
    changeOwnAddons(
      live.pid(),
      (addon) =>
        changed(addon) === null && addon.installedAt <= (at[addonKey(addon.transportUrl)] ?? 0),
      (addon) => {
        const value = changed(addon);
        return value && typeof value === "object" && !Array.isArray(value)
          ? value.off === true
          : undefined;
      },
    );
  };

  const placeOne = async (changes: Record<string, Json>): Promise<void> => {
    const pid = live.pid();
    const still = () => live.pid() === pid && !isNuvioProviderActive();
    if (!still()) return;
    const touched = new Set<string>();
    const wanted: { url: string; n: number; off: boolean }[] = [];
    for (const [key, value] of Object.entries(changes)) {
      const sent = value && typeof value === "object" && !Array.isArray(value) ? value.url : null;
      const held = findInstalled(key, typeof sent === "string" ? sent : undefined);
      if (value === null) {
        if (!held || builtIn(held)) continue;
        // Only on this device: the one it was taken off on tells the account itself.
        await uninstallAddon(held.id, held.transportUrl, { fromSync: true }).catch(() => undefined);
        if (!still()) return;
        touched.add(held.id);
        continue;
      }
      if (typeof value !== "object" || Array.isArray(value)) continue;
      const { url, n, off } = value;
      if (!usable(key, url)) continue;
      const place = {
        n: typeof n === "number" && n >= 0 ? n : Infinity,
        off: off === true,
      };
      // Placed under the address this device already has it by.
      if (held) {
        if (held.transportUrl !== url)
          elsewhere.set(key, { url: held.transportUrl, value: JSON.stringify(value) });
        wanted.push({ url: held.transportUrl, ...place });
        continue;
      }
      wanted.push({ url, ...place });
      try {
        // Beside one of the same kind set up differently, never in its place: that one is
        // synced under its own address.
        const { addon } = await installFromUrl(url, { newInstance: true, fromSync: true });
        if (addon.transportUrl !== url) {
          wanted[wanted.length - 1].url = addon.transportUrl;
          elsewhere.set(key, { url: addon.transportUrl, value: JSON.stringify(value) });
        }
        touched.add(addon.manifest.id);
        failed.delete(key);
      } catch {
        failed.set(key, Date.now());
      }
      if (!still()) return;
    }
    const urls = loadInstalled().map((addon) => addon.transportUrl);
    const present = wanted.filter(({ url }) => urls.includes(url)).sort((a, b) => a.n - b.n);
    if (present.length > 0) {
      // Places count among the addons that are passed on; the built-in ones keep their slots.
      const placed = new Set(present.map(({ url }) => url));
      const current = inInstalledOrder(loadInstalled());
      const before = current.map((addon) => addon.transportUrl);
      const slots = current.flatMap((addon, i) => (builtIn(addon) ? [] : [i]));
      const shared = slots.map((i) => before[i]).filter((url) => !placed.has(url));
      const places = new Map(shared.map((url) => [url, agreedPlace(url)]));
      for (const { url, n } of present) {
        const next = shared.findIndex((other) => (places.get(other) ?? -1) >= n);
        places.set(url, n);
        shared.splice(next < 0 ? shared.length : next, 0, url);
      }
      const order = before.slice();
      slots.forEach((slot, i) => (order[slot] = shared[i]));
      if (order.some((url, i) => url !== before[i])) saveOrderOnDevice(order);
      const disabled = loadDisabledAddons();
      for (const { url, off } of present) if (disabled.has(url) !== off) setAddonEnabled(url, !off);
    }
    for (const id of touched) {
      const installed = loadInstalled().some((addon) => addon.id === id);
      window.dispatchEvent(new CustomEvent("harbor:addons-changed", { detail: { id, installed } }));
    }
    if (present.length > 0 && touched.size === 0)
      window.dispatchEvent(new Event("harbor:addons-changed"));
  };

  const add = inTurn(placeOne, () => {
    since = 0;
    changed();
  });
  const usable = (key: string, url: Json): url is string =>
    typeof url === "string" &&
    addonKey(url) === key &&
    /^https?:\/\//i.test(url) &&
    !builtInUrl(url);

  return {
    read,
    readOwn,
    placeOwn,
    missing: (key: string, value: Json): boolean => {
      const url = value && typeof value === "object" && !Array.isArray(value) ? value.url : null;
      return usable(key, url) && !isElsewhere(key) && !findInstalled(key, url);
    },
    place: (changes: Record<string, Json>, known: Record<string, Json> = {}): void => {
      agreed = known;
      // Every look offers the missing ones again; asking a dead address each time would never end.
      const now = Date.now();
      const due = Object.entries(changes).filter(
        ([key, value]) =>
          value === null ||
          (now - (failed.get(key) ?? 0) >= ADDON_TRY_AGAIN_MS &&
            !(isElsewhere(key) && elsewhere.get(key)?.value === JSON.stringify(value))),
      );
      if (due.length === 0) return;
      since = now;
      add(Object.fromEntries(due));
    },
  };
}

const added = (changes: Record<string, Json>): Record<string, Json> =>
  Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== null));

/** As if the line was never looked at: what is here counts as older than what others have. */
function forgetLine(book: SyncBook, key: string): void {
  const ofLine = (name: string) => name === key || (key.endsWith("|") && name.startsWith(key));
  for (const held of [book.items, book.marks])
    for (const name of Object.keys(held)) if (ofLine(name)) delete held[name];
  for (const held of Object.values(book.known ?? {}))
    for (const name of Object.keys(held)) if (ofLine(name)) delete held[name];
  book.lines = book.lines.filter((line) => line !== key);
}

/** Nuvio's own profiles come and go with its sign-in, so of those nobody can tell. */
function isDeleted(profile: string, open: string): boolean {
  const here = rosterProfileIds();
  return !profile.startsWith("nuvio-") && here.includes(open) && !here.includes(profile);
}

/** One book for each profile, kept in memory for the open one. */
function bookShelf(
  pid: () => string,
  read: (pid: string) => string | null,
  write: (pid: string, text: string) => void,
  placed: () => void,
  open: (book: SyncBook) => SyncBook = (book) => book,
) {
  let held: { pid: string; book: SyncBook } | null = null;
  return {
    book: (): SyncBook => {
      if (held?.pid !== pid()) held = { pid: pid(), book: open(readBook(read(pid()), Date.now())) };
      return held.book;
    },
    // A book that says something has arrived never comes before the thing itself. Closed in
    // between, the device would take what it had for a new choice (BUG 50).
    save: (book: SyncBook): void => {
      const owner = pid();
      placed();
      write(owner, JSON.stringify(book));
    },
  };
}

import { invoke } from "@tauri-apps/api/core";
import { activeProfileId, profilesHere } from "@/lib/active-profile-id";
import {
  firstLibraryOwner,
  libraryName,
  nuvioLibraries,
  nuvioLibrary,
  openLibrary,
  usedPlaces,
} from "./first-library";

/**
 * Liked songs, songs played last and own playlists, by profile. Each text is made and read by
 * `music/backup.rs`. They have their own place in a backup, since an older version would try to
 * put them in localStorage, where a big library has no room.
 */
export type MusicLibraries = Record<string, string>;

/** With Nuvio, whoever has the first library can have a second one: see `hasFirstLibrary`. */
const SECOND = "second:";

/** The people on a Nuvio account go by their place on it, like the rest of what is kept for them. */
const NUVIO = /^nuvio-([1-6])$/;

/** Whose a library of the file is. */
export const musicOwner = (key: string) =>
  key.startsWith(SECOND) ? key.slice(SECOND.length) : key;

const inApp = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
/** An app without Music, or a version of it without these commands. */
const NO_MUSIC = /^Music is unavailable|^Command \S+ not (?:found|allowed)/i;

/** What the app calls the library that goes under `key` in a backup. */
function libraryOf(key: string): string | null {
  const slot = NUVIO.exec(key)?.[1];
  if (slot) return nuvioLibrary(Number(slot));
  if (key.startsWith(SECOND)) return nuvioLibraries().shared;
  return key === firstLibraryOwner() ? null : libraryName(key);
}

/** Songs that can't go along, since their address holds a key: `music/backup.rs` starts with how many. */
const LEFT_OUT = /^\{"left_out":[1-9]\d*([,}])/;

/**
 * `unread`: there is a library that can't be read. The others go along all the same.
 * `songsLeftOut`: some songs stay out of the file.
 */
export async function musicLibrariesForBackup(): Promise<{
  libraries: MusicLibraries;
  unread: boolean;
  songsLeftOut: boolean;
}> {
  const libraries: MusicLibraries = {};
  let unread = false;
  let songsLeftOut = false;
  if (!inApp()) return { libraries, unread, songsLeftOut };
  const people = profilesHere().map((one) => one.id);
  const keys = new Set([...people, activeProfileId()]);
  if (people.length > 0) keys.add(`${SECOND}${firstLibraryOwner()}`);
  for (let slot = 1; slot <= 6; slot++) if (nuvioLibrary(slot) !== null) keys.add(`nuvio-${slot}`);
  for (const key of keys) {
    try {
      const text = await invoke<unknown>("music_backup_read", { profile: libraryOf(key) });
      if (typeof text !== "string" || text === "") continue;
      const leftOut = LEFT_OUT.exec(text);
      if (leftOut) songsLeftOut = true;
      // With nothing behind the number there is no library to bring back.
      if (leftOut?.[1] !== "}") libraries[key] = text;
    } catch (error) {
      if (NO_MUSIC.test(String(error))) break;
      console.warn("[backup] a Music library could not be read", error);
      unread = true;
    }
  }
  return { libraries, unread, songsLeftOut };
}

/** Whether there are songs in a library, the open one if none is named. One that can't be read may hold some. */
export async function hasSongsHere(profile = openLibrary()): Promise<boolean> {
  if (!inApp()) return false;
  try {
    const text = await invoke<unknown>("music_backup_read", { profile });
    return typeof text === "string" && text !== "";
  } catch (error) {
    return !NO_MUSIC.test(String(error));
  }
}

/** The profiles whose libraries these are. */
export const musicOwners = (libraries: MusicLibraries): Set<string> =>
  new Set(
    Object.keys(libraries)
      .filter((key) => !NUVIO.test(key))
      .map(musicOwner),
  );

/** Those of people on a Nuvio account, who are no profiles of this device. */
export const nuvioLibrariesIn = (libraries: MusicLibraries): MusicLibraries =>
  Object.fromEntries(Object.entries(libraries).filter(([key]) => NUVIO.test(key)));

export function readMusicLibraries(value: unknown): MusicLibraries | null {
  if (!value || typeof value !== "object") return null;
  const texts = Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== "",
  );
  return texts.length > 0 ? Object.fromEntries(texts) : null;
}

/**
 * Only adds. `placeOf` says who on this device a library of the file is for, or null when that
 * person isn't here. False when one was not put back.
 */
export async function restoreMusicLibraries(
  libraries: MusicLibraries,
  placeOf: (profile: string) => string | null,
  onShared = () => {},
): Promise<boolean> {
  // The browser version has no Music to put them in.
  if (!inApp()) return Object.keys(libraries).length === 0;
  let all = true;
  for (const [key, library] of Object.entries(libraries)) {
    const place = NUVIO.test(key) ? key : placeOf(musicOwner(key));
    if (place === null) {
      console.warn("[backup] a Music library belongs to nobody on this device");
      all = false;
      continue;
    }
    // Only the people on a Nuvio account and who has the first library have use for a second one, so
    // for anybody else it joins the first.
    const isShared =
      key.startsWith(SECOND) && (place === firstLibraryOwner() || usedPlaces().length > 0);
    const profile = libraryOf(isShared ? key : place);
    try {
      await invoke("music_backup_restore", { profile, library });
      if (isShared) onShared();
    } catch (error) {
      console.warn("[backup] a Music library could not be restored", error);
      all = false;
    }
  }
  return all;
}

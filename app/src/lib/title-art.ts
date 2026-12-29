import { useSyncExternalStore } from "react";
import {
  activeScopedProfileId,
  isNuvioProviderActive,
  profilesHere,
} from "@/lib/active-profile-id";
import { keepIfDamaged, setItemWithRecovery } from "@/lib/storage-recovery";
import {
  dropTitlePictures,
  loadTitlePictures,
  pictureOf,
  subscribeTitlePictures,
  titlePicturesKnown,
  titlePictureUrl,
} from "@/lib/title-pictures";
import { publicCover } from "@/lib/tv-link/public-artwork";

/**
 * The pictures a person chose for titles, one store per profile. Each kind of picture of a title
 * has its own moment, so two devices can change different ones. Null is "the original again" and
 * stays written down: only so do the other devices hear of it.
 */
export const ART_FIELDS = ["poster", "backdrop", "logo"] as const;
export type ArtField = (typeof ART_FIELDS)[number];
export type ArtChoice = [value: string | null, at: number];
export type ArtRecord = Partial<Record<ArtField, ArtChoice>>;
export type ArtBook = Map<string, ArtRecord>;

export const TITLE_ART_KEY = "harbor.title-art.v1.";
/** The moment of everything chosen before moments were kept. It says nothing about names. */
const TAKEN_OVER = 1;
const IMPORTED_KEY = "harbor.title-art.imported.v1";
const LATEST = 2 ** 52;
/** Chosen for everyone on the device, before each profile had its own. Older apps still read them. */
const OLD_KEYS: Record<ArtField, string> = {
  poster: "harbor:title-posters",
  backdrop: "harbor:title-backdrops",
  logo: "harbor:title-logos",
};

export const isMoment = (at: unknown): at is number =>
  Number.isSafeInteger(at) && (at as number) > 0 && (at as number) <= LATEST;

export function readChoice(raw: unknown): ArtChoice | null {
  if (!Array.isArray(raw)) return null;
  const [value, at] = raw as unknown[];
  if (!isMoment(at)) return null;
  if (value === null) return [null, at];
  return typeof value === "string" && (/^https?:\/\/./.test(value) || pictureOf(value))
    ? [value, at]
    : null;
}

export function readArtRecord(raw: unknown): ArtRecord {
  const out: ArtRecord = {};
  if (!raw || typeof raw !== "object") return out;
  for (const field of ART_FIELDS) {
    const choice = readChoice((raw as Record<string, unknown>)[field]);
    if (choice) out[field] = choice;
  }
  return out;
}

/** Whether `a` counts over `b`. The same answer on every device, also for the same moment. */
export function counts(a: ArtChoice, b: ArtChoice | undefined): boolean {
  if (!b || a[1] !== b[1]) return !b || a[1] > b[1];
  return (a[0] ?? "") > (b[0] ?? "");
}

let owner = "";
let book: ArtBook = new Map();
/** New with every change, also when only a picture arrived. */
let seen = {};
const listeners = new Set<() => void>();
const emit = () => {
  seen = {};
  listeners.forEach((listener) => listener());
};

function readBook(profile: string): ArtBook {
  const key = TITLE_ART_KEY + profile;
  const out: ArtBook = new Map();
  try {
    keepIfDamaged(key, (value) => !!value && typeof value === "object" && !Array.isArray(value));
    const raw = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
    for (const [id, row] of Object.entries(raw)) {
      const record = readArtRecord(row);
      if (Object.keys(record).length > 0) out.set(id, record);
    }
  } catch {
    /* read as empty */
  }
  return out;
}

const writeBook = (profile: string, next: ArtBook): boolean =>
  setItemWithRecovery(TITLE_ART_KEY + profile, JSON.stringify(Object.fromEntries(next)));

/** Everyone here saw the pictures chosen before, so each keeps them as their own. */
function takeOverOld(): void {
  const old = ART_FIELDS.map((field) => localStorage.getItem(OLD_KEYS[field]) ?? "");
  if (old.every((raw) => raw === "")) return;
  const stamp = JSON.stringify(old);
  // A backup of an older version can bring them again later: then what is missing is added.
  // Each kind of account has its own people, who come along when it is first used.
  const done = isNuvioProviderActive() ? `${IMPORTED_KEY}.nuvio` : IMPORTED_KEY;
  if (localStorage.getItem(done) === stamp) return;
  const chosen: Array<[string, ArtField, ArtChoice]> = [];
  ART_FIELDS.forEach((field, i) => {
    try {
      for (const [id, url] of Object.entries(JSON.parse(old[i] || "{}") as object)) {
        const choice = readChoice([url, TAKEN_OVER]);
        if (choice) chosen.push([id, field, choice]);
      }
    } catch {
      /* damaged: nothing to take over */
    }
  });
  const people = isNuvioProviderActive()
    ? [1, 2, 3, 4, 5, 6].map((slot) => `nuvio-${slot}`)
    : profilesHere().map(({ id }) => id);
  let kept = true;
  for (const profile of new Set([activeScopedProfileId(), ...people])) {
    const next = readBook(profile);
    let news = false;
    for (const [id, field, choice] of chosen) {
      const record = next.get(id) ?? {};
      if (record[field]) continue;
      next.set(id, { ...record, [field]: choice });
      news = true;
    }
    if (news) kept = writeBook(profile, next) && kept;
  }
  if (kept) setItemWithRecovery(done, stamp);
}

/** Reads again who is here and what they chose. */
export function reloadTitleArt(): void {
  try {
    takeOverOld();
  } catch {
    /* tried again at the next start */
  }
  owner = activeScopedProfileId();
  book = readBook(owner);
  emit();
}

export function titleArtBook(): { profile: string; book: ReadonlyMap<string, ArtRecord> } {
  return { profile: owner, book };
}

/** What was chosen, as it is kept: an address, `pic:<id>`, or null for the original. */
export const chosenArt = (id: string | undefined, field: ArtField): string | null =>
  (id && book.get(id)?.[field]?.[0]) || null;

/** The address to show. Nothing for the original, or while an own picture isn't here. */
export function titleArt(id: string | undefined, field: ArtField): string | undefined {
  const value = chosenArt(id, field);
  if (!value) return undefined;
  const picture = pictureOf(value);
  return picture ? titlePictureUrl(picture) : value;
}

/** What may be kept: an own picture's address is only good until Pier closes. */
export const lasting = (url: string | null | undefined): string | undefined =>
  !url || url.startsWith("blob:") ? undefined : url;

export function subscribeTitleArt(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useTitleArt(id: string | undefined, field: ArtField): string | undefined {
  return useSyncExternalStore(
    subscribeTitleArt,
    () => titleArt(id, field),
    () => undefined,
  );
}

/** Changes once for every change, for lists that work out many pictures at a time. */
export const useTitleArtBook = (): unknown =>
  useSyncExternalStore(
    subscribeTitleArt,
    () => seen,
    () => seen,
  );

/** Fresh from the store: another window may have written since. */
function change(work: (next: ArtBook) => boolean): boolean {
  const next = readBook(owner);
  if (!work(next)) return true;
  if (!writeBook(owner, next)) return false;
  book = next;
  emit();
  return true;
}

/** The other names of the same title: chosen in the same moment, and the same. */
function namesOf(held: ArtBook, ids: readonly string[], field: ArtField): Set<string> {
  const all = new Set(ids);
  for (const id of ids) {
    const own = held.get(id)?.[field];
    if (!own?.[0] || own[1] === TAKEN_OVER) continue;
    for (const [other, record] of held)
      if (record[field]?.[0] === own[0] && record[field]?.[1] === own[1]) all.add(other);
  }
  return all;
}

/**
 * Sets one picture of a title under all the names it is known by, or brings the original back with
 * null. False when it could not be kept.
 */
export function setTitleArt(
  ids: readonly string[],
  field: ArtField,
  value: string | null,
  now = Date.now(),
): boolean {
  const wanted = value === null ? null : (publicCover(value) ?? value);
  if (!readChoice([wanted, 1])) return false;
  return change((next) => {
    const names = [...namesOf(next, ids.filter(Boolean), field)];
    if (names.every((id) => (next.get(id)?.[field]?.[0] ?? null) === wanted)) return false;
    const at = Math.min(
      LATEST,
      Math.max(now, ...names.map((id) => (next.get(id)?.[field]?.[1] ?? 0) + 1)),
    );
    for (const id of names) next.set(id, { ...next.get(id), [field]: [wanted, at] });
    return true;
  });
}

/** What came from the other devices, already compared. */
export function placeSyncedArt(changes: ReadonlyMap<string, ArtRecord>): boolean {
  return change((next) => {
    for (const [id, record] of changes) next.set(id, { ...next.get(id), ...record });
    return changes.size > 0;
  });
}

/** The own pictures somebody on this device uses, whoever is open now. */
export function usedPictures(): Set<string> {
  const used = new Set<string>();
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(TITLE_ART_KEY)) continue;
    for (const [, id] of (localStorage.getItem(key) ?? "").matchAll(/"pic:([0-9a-f]{16,64})"/g))
      used.add(id);
  }
  return used;
}

reloadTitleArt();
if (typeof window !== "undefined") {
  subscribeTitlePictures(emit);
  for (const event of [
    "harbor:active-profile-changed",
    "harbor:profiles-updated",
    "harbor:nuvio-profile-changed",
    "harbor:nuvio-state-changed",
    "harbor:account-provider-changed",
  ])
    window.addEventListener(event, () => {
      if (activeScopedProfileId() !== owner) reloadTitleArt();
    });
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key.startsWith(TITLE_ART_KEY)) reloadTitleArt();
  });
  // Only here, before anybody chose anything new, is what nobody uses surely left over.
  if (!titlePicturesKnown() && usedPictures().size > 0)
    void loadTitlePictures().then((known) =>
      known ? dropTitlePictures(usedPictures()) : undefined,
    );
}

/** A season has pictures of its own, kept under its show. */
export const seasonArtId = (titleId: string, season: number): string => `${titleId}#s${season}`;

import { isNuvioProviderActive } from "@/lib/active-profile-id";
import {
  ART_FIELDS,
  counts,
  placeSyncedArt,
  readArtRecord,
  titleArtBook,
  type ArtChoice,
  type ArtRecord,
} from "@/lib/title-art";
import {
  isSmallPicture,
  loadTitlePictures,
  pictureOf,
  smallTitlePicture,
  takeTitlePicture,
  titlePicturesKnown,
} from "@/lib/title-pictures";
import { ownId } from "./own-lines";
import { publicCover } from "./public-artwork";
import type { Json, SyncItems } from "./sync";

/** The chosen pictures of the open profile, joined with its two files on GitHub. */
export type TitleArtShelf = {
  /** What the files are missing. Null when it takes no part now. */
  round: (
    files: { covers: SyncItems; pictures: SyncItems },
    now: number,
  ) => { covers: SyncItems; pictures: SyncItems } | null;
};

export const COVER = "art|";
export const PICTURE = "pic|";
/** All small own pictures of a person together, as text. About twenty posters. */
export const PICTURES_BUDGET = 700_000;

/** Whether a choice may go into a file: an open address, an own picture, or the original. */
const travels = ([value]: ArtChoice): boolean =>
  value === null || pictureOf(value) !== null || publicCover(value) === value;

/** Only what may be there counts. An address of a server at home is nobody else's business. */
function readLine(value: Json): ArtRecord {
  const record = readArtRecord(value);
  for (const field of ART_FIELDS)
    if (record[field] && !travels(record[field])) delete record[field];
  return record;
}

const used = (items: SyncItems): Set<string> => {
  const out = new Set<string>();
  // As text: a line of a newer app may use a picture in a way this one doesn't know.
  for (const { v } of Object.values(items))
    for (const [, id] of JSON.stringify(v).matchAll(/"pic:([0-9a-f]{16,64})"/g)) out.add(id);
  return out;
};

function pictureNews(covers: SyncItems, items: SyncItems, now: number): SyncItems {
  if (!titlePicturesKnown()) {
    void loadTitlePictures();
    return {};
  }
  const news: SyncItems = {};
  const wanted = used(covers);
  let size = 0;
  for (const [key, { at, v }] of Object.entries(items)) {
    if (!key.startsWith(PICTURE) || v === null) continue;
    const id = key.slice(PICTURE.length);
    if (!wanted.has(id)) {
      news[key] = { at: Math.max(now, at + 1), v: null };
      continue;
    }
    size += JSON.stringify(v).length;
    if (isSmallPicture(v)) takeTitlePicture(id, v);
  }
  for (const id of [...wanted].sort()) {
    const key = PICTURE + id;
    const small = smallTitlePicture(id);
    // Past the limit it stays on this device: nothing that already went along is pushed out.
    if (!small || (items[key]?.v ?? null) !== null || size + small.length > PICTURES_BUDGET)
      continue;
    size += small.length;
    news[key] = { at: Math.max(now, (items[key]?.at ?? 0) + 1), v: small };
  }
  return news;
}

export const titleArtShelf: TitleArtShelf = {
  round: ({ covers, pictures }, now) => {
    // A Nuvio profile is not the one whose files these are.
    if (isNuvioProviderActive()) return null;
    const { book } = titleArtBook();
    const lines = new Map<string, ArtRecord>();
    for (const [key, { v }] of Object.entries(covers))
      if (key.startsWith(COVER) && ownId(key.slice(COVER.length)))
        lines.set(key.slice(COVER.length), readLine(v));

    const take = new Map<string, ArtRecord>();
    for (const [id, line] of lines) {
      const own = book.get(id);
      const newer = ART_FIELDS.filter((field) => line[field] && counts(line[field], own?.[field]));
      if (newer.length > 0)
        take.set(id, Object.fromEntries(newer.map((field) => [field, line[field]])));
    }

    const news: SyncItems = {};
    for (const [id, own] of book) {
      if (!ownId(id)) continue;
      const line = lines.get(id);
      const newer = ART_FIELDS.filter(
        (field) => own[field] && travels(own[field]) && counts(own[field], line?.[field]),
      );
      if (newer.length === 0) continue;
      const held = covers[COVER + id];
      const rest = held?.v && typeof held.v === "object" && !Array.isArray(held.v) ? held.v : {};
      news[COVER + id] = {
        at: Math.max(held?.at ?? 0, ...newer.map((field) => own[field]![1])),
        v: { ...rest, ...Object.fromEntries(newer.map((field) => [field, own[field]!])) } as Json,
      };
    }
    if (take.size > 0 && !placeSyncedArt(take)) return null;
    return { covers: news, pictures: pictureNews({ ...covers, ...news }, pictures, now) };
  },
};

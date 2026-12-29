import { cleanText } from "./backup-addresses";
import { type Gaps, harmless, isBag, KEY_NAME, LEAVE } from "./backup-without-keys";
import { hasUrlSecrets } from "./iptv/url-credentials";

// What goes into a backup without keys from a place that nobody listed as harmless.

/**
 * Lists of the app itself. Each entry goes or stays by itself, so that one with a key in it does
 * not keep all the others out. `parts`: an entry can go without a part of it.
 */
const KNOWN: Array<{ key: RegExp; parts: boolean }> = [
  // A message without its words would be nothing, so a chat goes whole.
  { key: /^harbor\.assistant\.chats\.v1\./, parts: false },
  { key: /^harbor\.queue\.(?:v1$|v2\.)/, parts: true },
  { key: /^harbor\.music\.listening-profiles\.v1$/, parts: false },
  { key: /^harbor\.music\.recent-(?:contexts|destinations)\.v1$/, parts: true },
];
const knownAs = (key: string) => KNOWN.find((one) => one.key.test(key));

const RANDOM = /(?=[^\s]*\d)(?=[^\s]*[a-z])[\w+/=.-]{20,}/i;
/** The same in a sentence, where the name of a file has dots as well. */
const RANDOM_WORD = /(?=[\w+/=-]*\d)(?=[\w+/=-]*[a-z])[\w+/=-]{20,}/i;
const PROFILE_IDS = /p_[a-z0-9]+_[a-z0-9]+/g;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ID_NAME = /^(?:id|ids|key)$|Ids?$|_ids?$/;

/** Three parts with dots between them, as in a signed sign-in, however short each one is. */
const DOTTED = /(?=[^\s]*\d)(?:[\w+/=-]{10,}\.){2}[\w+/=-]{10,}/;

/**
 * Public services whose addresses are the same for everybody. A link to anywhere else can be
 * somebody's own, whatever it looks like, so nothing with one in it goes.
 */
const PAGES =
  /^(?:https:\/\/(?:[\w-]+\.)*(?:imdb\.com|themoviedb\.org|thetvdb\.com|youtube\.com|youtu\.be|wikipedia\.org|trakt\.tv|letterboxd\.com|myanimelist\.net|anilist\.co|kitsu\.(?:app|io))(?=[/?#]|$)|stremio:\/\/\/(?:search|detail)[/?])/i;
/** What those may be asked. */
const ASKED = /^(?:v|t|q|s|search|type|season|episode|lang|language|hl)=/;
const LINK = /https?:\/\/[^\s"'<>]+/gi;

/** Whether this is the address of a page everybody can open, with nothing else in it. */
function isOrdinary(address: string): boolean {
  if (!PAGES.test(address) || cleanText(address) !== address || hasUrlSecrets(address))
    return false;
  // Signs that part an address, written so that they don't show.
  if (/%(?:2[36f]|3[adf]|40)/i.test(address) || address.search(UUID) >= 0) return false;
  const [, path, query, hash] = /^([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/s.exec(address)!;
  if (query?.split("&").some((one) => !ASKED.test(one))) return false;
  if (hash && !/^[\p{L}_-]{1,40}$/u.test(hash)) return false;
  const looksMade = (word: string) => word.length >= 16 && /\d/.test(word) && /[a-z]/i.test(word);
  return !`${path}/${query ?? ""}`.split(/[/&=\-_.,:+()]/).some(looksMade);
}

const MARK = "\u0001";
const MARKED = new RegExp(`${MARK}(\\d+)${MARK}`, "g");

/** The value with a mark for every ordinary link, and what the marks stand for. */
function marked(value: unknown, links: string[]): unknown {
  if (typeof value === "string") {
    if (value.includes(MARK)) return value;
    const mark = (link: string) => {
      const end = /[).,;:!?]*$/.exec(link)![0];
      const address = link.slice(0, link.length - end.length);
      return isOrdinary(address) ? `${MARK}${links.push(address) - 1}${MARK}${end}` : link;
    };
    return PAGES.test(value) && !/\s/.test(value.trim()) ? mark(value) : value.replace(LINK, mark);
  }
  if (Array.isArray(value)) return value.map((one) => marked(one, links));
  if (!isBag(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, held]) => [name, marked(held, links)]),
  );
}
const unmarked = (value: unknown, links: string[]): unknown => {
  if (typeof value === "string")
    return value.replace(MARKED, (all, at: string) => links[Number(at)] ?? all);
  if (Array.isArray(value)) return value.map((one) => unmarked(one, links));
  if (!isBag(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, held]) => [name, unmarked(held, links)]),
  );
};

/** The fields of the app's own lists are words, or as short as a number. */
const FIELD = /^(?:[a-z_-]{1,30}|[\w.:-]{1,7})$/i;

/**
 * Whether any text in it looks made up by a machine, other than the ids of the app. In a sentence a
 * key of under 20 signs, or of only letters or only digits, can't be told from a word or a number.
 */
function looksLikeKey(value: unknown, known: boolean, name = ""): boolean {
  if (Array.isArray(value)) return value.some((one) => looksLikeKey(one, known, name));
  if (isBag(value))
    return Object.entries(value).some(
      ([field, held]) =>
        (known ? !FIELD.test(field) : looksLikeKey(field, false)) ||
        looksLikeKey(held, known, field),
    );
  if (typeof value !== "string" || value.startsWith("data:image/")) return false;
  const isId = ID_NAME.test(name);
  // A playlist or an album is called something like that at its service.
  if (known && isId) return false;
  let text = value.replace(PROFILE_IDS, "").replace(MARKED, "");
  // What is left with an address in it now is a picture, from a site that needs no key.
  text = text.replace(/https:\/\/[^\s"]+/g, "");
  if (isId) text = text.replace(UUID, "");
  if (!/\s/.test(value.trim())) return RANDOM.test(text);
  return RANDOM_WORD.test(text) || DOTTED.test(text);
}

type Trail = { path: string[]; gaps: string[][] };

/** What of one entry may go, or LEAVE. */
function entry(value: unknown, whole: boolean, known: boolean, trail?: Trail): unknown {
  const links: string[] = [];
  const gaps: string[][] = [];
  const kept = harmless(marked(value, links), whole, { path: trail?.path ?? [], gaps });
  if (kept === LEAVE || looksLikeKey(kept, known)) return LEAVE;
  trail?.gaps.push(...gaps);
  return unmarked(kept, links);
}

/** Whether an entry of such a list never goes, so that it stays here in a restore. */
export function staysOut(key: string): ((item: unknown) => boolean) | undefined {
  const known = knownAs(key);
  return known && ((item) => entry(item, !known.parts, true) === LEAVE);
}

/** Something nobody listed goes when it can't hold a key. */
export function unlisted(key: string, text: string, gaps?: Gaps): string | null {
  if (KEY_NAME.test(key)) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return /^[a-z][a-z-]{0,24}$/i.test(text) ? text : null;
  }
  if (typeof value === "string") return null;
  const known = knownAs(key);
  if (!known || value === null || typeof value !== "object") {
    const kept = entry(value, true, false);
    return kept === LEAVE ? null : JSON.stringify(kept);
  }
  const found: string[][] = [];
  const idOf = (item: unknown) => (isBag(item) && typeof item.id === "string" ? [item.id] : []);
  const list = (items: unknown[], path: string[]) =>
    items
      .map((item) =>
        entry(item, !known.parts, true, { path: [...path, ...idOf(item)], gaps: found }),
      )
      .filter((item) => item !== LEAVE);
  let kept: unknown;
  if (Array.isArray(value)) kept = list(value, []);
  else {
    const out: Record<string, unknown> = {};
    for (const [name, held] of Object.entries(value)) {
      if (Array.isArray(held) && /^[a-z_]{1,30}$/i.test(name)) out[name] = list(held, [name]);
      else {
        const one = entry({ [name]: held }, !known.parts, true, { path: [], gaps: found });
        if (one !== LEAVE) Object.assign(out, one);
        // Only the name of a field, never one that is itself something stored.
        else if (/^[a-z_]{1,30}$/i.test(name)) found.push([name]);
      }
    }
    kept = out;
  }
  if (gaps && found.length > 0) gaps[key] = found;
  return JSON.stringify(kept);
}

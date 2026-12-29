import { isHomeHost } from "@/lib/home-address";
import type { MusicTrack } from "@/lib/music/types";

/** A radio station as the open directory at radio-browser.info knows it. */
export type Station = {
  /** The directory's own id, the same on every device and server. */
  id: string;
  name: string;
  /** Empty for a favorite from another device until the directory was asked. */
  url: string;
  logo: string;
  /** Two letters, or empty. */
  country: string;
  language: string;
  tags: string[];
};

/** What the page offers as kinds. `find` is what the directory is asked for. */
export const STATION_KINDS = [
  { id: "pop", find: "pop" },
  { id: "rock", find: "rock" },
  { id: "jazz", find: "jazz" },
  { id: "classical", find: "classical" },
  { id: "news", find: "news" },
  { id: "talk", find: "talk" },
  { id: "sports", find: "sport" },
  { id: "dance", find: "dance" },
  { id: "electronic", find: "electronic" },
  { id: "hiphop", find: "hip" },
  { id: "country", find: "country" },
  { id: "eighties", find: "80s" },
  { id: "nineties", find: "90s" },
  { id: "oldies", find: "oldies" },
  { id: "chill", find: "chill" },
  { id: "ambient", find: "ambient" },
  { id: "metal", find: "metal" },
  { id: "folk", find: "folk" },
  { id: "latin", find: "latin" },
  { id: "reggae", find: "reggae" },
  { id: "blues", find: "blues" },
  { id: "soul", find: "soul" },
  { id: "children", find: "children" },
] as const;

export type StationKind = (typeof STATION_KINDS)[number]["id"];

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isStationId = (id: unknown): id is string => typeof id === "string" && ID.test(id);

export const stationText = (value: unknown, max: number): string =>
  typeof value === "string"
    ? value
        // Letters that aren't seen, and those that turn the text around.
        .replace(/[\p{Cc}\p{Cf}]/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
        .trim()
    : "";

/** Anybody may add a station, so an address may only lead to the internet, never into the home. */
export function streamAddress(value: unknown): string {
  if (typeof value !== "string" || value.length > 2000) return "";
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    const host = url.hostname;
    // A name without a dot, or fritz.box, is only known at home.
    if (isHomeHost(host) || /^[^.[]*$|\.(box|home)\.?$/.test(host)) return "";
    return url.href;
  } catch {
    return "";
  }
}

/** One line of the directory's answer. Null when it can't be played or named. */
export function readStation(raw: unknown): Station | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const name = stationText(row.name, 120);
  const url = streamAddress(row.url_resolved) || streamAddress(row.url);
  if (!isStationId(row.stationuuid) || !name || !url) return null;
  const logo = streamAddress(row.favicon);
  return {
    id: row.stationuuid.toLowerCase(),
    name,
    url,
    // A picture over plain http would tell anybody on the way what is looked at.
    logo: logo.startsWith("https:") ? logo : "",
    country: /^[a-z]{2}$/i.test(String(row.countrycode))
      ? String(row.countrycode).toUpperCase()
      : "",
    language: stationText(row.language, 60).split(",")[0],
    tags: readTags(typeof row.tags === "string" ? row.tags.split(",") : []),
  };
}

export function readTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const tags = raw
    .map((tag) => stationText(tag, 40).toLowerCase())
    .filter((tag) => tag && !tag.includes("://"));
  return [...new Set(tags)].slice(0, 12);
}

const plain = (word: string): string => word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Whole words, or beginnings of words when they end in "*", in any alphabet. */
const words = (list: string): RegExp =>
  new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${plain(list)
      .replace(/\s*,\s*/g, "|")
      .replace(/\*/g, "\\p{L}*")})(?![\\p{L}\\p{N}])`,
    "u",
  );

const EIGHTEEN = /(^|[^\p{L}\p{N}])(18\s?\+|\+\s?18)/u;
const PORN = words(
  "porn*, порн*, xxx, erotic*, erotik*, erotiq*, эрот*, hentai, nsfw, bdsm, fetish*, adults? only, only adults",
);
/** Only as a tag: names of bands and places have it too. */
const SEX = /^(sex|sexo|sexe|sesso|секс|adult|adults|adulto|adultos)$/u;
const ADULT = words(
  "sex*, секс*, explicit, uncensored, adults?, cannabis, weed, stoner, fuck*, shit*, bitch*",
);
/** What plays for grown-ups in the sense of calm: no reason to keep it from anybody. */
const CALM = /\badult (contemporary|hits|alternative|album|standards|pop|rock)\b/g;
/** Somebody talks, so nobody can say what will be talked about. */
const TALK = words(
  "news*, talk*, politi*, polit*, полит*, debat*, comedy, comedia, humor*, humour*, podcast*, opinion*, " +
    "crime, call-?in, speech, spoken, info, infos, informa*, noticia*, nachricht*, actualit*, notizi*, " +
    "новост*, wiadomosc*, haber*, hablad*, current affairs, interview*, entrevista*, election*, " +
    "eleccion*, wahl*, npr, public radio, community radio, sport*, deport*, esport*, спорт*, football, " +
    "futbol*, futebol*, fussball, soccer, baseball, basketball, hockey, relig*, sermon*, preach*, " +
    "church*, bible*, bibli*, quran*, koran*, prayer*, conspir*, horror",
);
const MUSIC = words(
  "music*, musi[ck]*, musiq*, muzi*, muzy*, музык*, pop, k-?pop, j-?pop, rock*, jazz*, classical, classic, " +
    "klassi*, clasic*, классик*, dance, electro*, techno, house, trance, edm, metal, punk, indie, " +
    "alternative, hip-? ?hop, r&b, rnb, funk, oldies, chill*, ambient, folk*, latin*, salsa, reggae, " +
    "blues, soul, country, piano, guitar, opera, instrumental, soundtracks?, lounge, disco, swing, " +
    "hits, top 40, charts?, christmas, [4-9]0s, 00s, 2000s, kids?, child*, kinder*, infantil, enfants?, " +
    "lullab*, family",
);
/** Languages without spaces between words. */
const MUSIC_ANYWHERE = /音乐|音樂|音楽|음악/u;

/** Marked as made for grown-ups only: kept out for everybody. */
export const isAdultStation = (station: Pick<Station, "name" | "tags">): boolean =>
  [station.name, ...station.tags]
    .map(plain)
    .some((word, at) => PORN.test(word) || EIGHTEEN.test(word) || (at > 0 && SEX.test(word)));

/**
 * The rule for a child's profile: only stations that say they play music or are made for
 * children, and say nothing of talk, news, sports or anything for grown-ups. The directory has
 * no ages, so a station that says nothing about itself is not shown.
 */
export function stationForChild(station: Pick<Station, "name" | "tags">): boolean {
  if (isAdultStation(station)) return false;
  const all = [station.name, ...station.tags].map((word) => plain(word).replace(CALM, "$1"));
  if (all.some((word) => ADULT.test(word) || TALK.test(word))) return false;
  return all.slice(1).some((tag) => MUSIC.test(tag) || MUSIC_ANYWHERE.test(tag));
}

const PREFIX = "radio:";

export const isRadioTrack = (track: Pick<MusicTrack, "id"> | null | undefined): boolean =>
  !!track?.id?.startsWith(PREFIX);

export const radioStationId = (track: Pick<MusicTrack, "id">): string =>
  isRadioTrack(track) ? track.id.slice(PREFIX.length) : "";

/** A station for the music player. It has no length: it is live. */
export function stationTrack(station: Station, place: string): MusicTrack {
  return {
    id: PREFIX + station.id,
    connectorId: "direct",
    sourceId: station.id,
    playbackUrl: station.url,
    title: station.name,
    artist: place,
    artwork: station.logo,
    durationSeconds: 0,
    durationLabel: "",
  };
}

/** The station's country in the reader's own language, or what else says where it is from. */
export function stationPlace(station: Pick<Station, "country" | "tags">, language: string): string {
  if (station.country)
    try {
      return new Intl.DisplayNames([language], { type: "region" }).of(station.country) ?? "";
    } catch {
      return station.country;
    }
  return station.tags[0] ?? "";
}

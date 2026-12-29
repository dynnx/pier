import { countryOfWord, detectCountry, type Country } from "./country-detect";
import type { EpgProgram, IptvChannel } from "./types";
import { findCurrent } from "./xmltv";

/**
 * What Live TV's "On now" page shows: the programmes that are on, by kind, each channel once and
 * under a name a person would use. Everything here is for display; the lists stay as they are.
 */

export type Kind = "sports" | "movies" | "shows" | "docs" | "kids" | "news" | "music" | "other";

export const KINDS: readonly Kind[] = [
  "sports",
  "movies",
  "shows",
  "docs",
  "kids",
  "news",
  "music",
  "other",
];

/** What a row of each is called. */
export const KIND_NAMES: Record<Kind, string> = {
  sports: "Sports",
  movies: "Movies",
  shows: "Entertainment",
  docs: "Documentaries",
  kids: "Kids & Family",
  news: "News",
  music: "Music",
  other: "More on now",
};

const ADULT =
  /(?<!\p{L})(xxx|adult(s|os|e|es)?(?! ?swim)|porn\p{L}*|hardcore|nsfw|erot\p{L}*|playboy|brazzers|hustler|dorcel|penthouse|взросл\p{L}*)(?!\p{L})|(?<!\d)18\s*\+|\+\s*18(?!\d)/iu;
/** Words that say more about a group than about a channel: "Sex and the City" is a series. */
const NOT_FOR_ALL = /(?<!\p{L})(ppv|vip|sex)(?!\p{L})/iu;
const ONLY_SIGNS = /^[\s#*\-=._|~>]+$/;

/** An adult channel, or a heading written as a channel. */
export function isJunk(name: string): boolean {
  return ADULT.test(name) || ONLY_SIGNS.test(name);
}

/** A group of adult or pay-per-view channels. */
export function isJunkGroup(group: string): boolean {
  return isJunk(group) || NOT_FOR_ALL.test(group);
}

// "News" before "sports" and "kids" before "movies": "Disney Movies" is for children.
const CHANNEL_KINDS: ReadonlyArray<[Kind, RegExp]> = [
  [
    "kids",
    /\b(kids?|cartoons?|disney|nick(elodeon| jr)?|junior(?!\s+\p{L})|baby ?tv|boomerang|cbeebies|kinder|enfants|infantil|animation)\b/iu,
  ],
  [
    "news",
    /\b(news|cnn|msnbc|cnbc|bloomberg|newsmax|al\s?jazeera|nachrichten|noticias|weather)\b/i,
  ],
  [
    "sports",
    /\b(sports?|deportes|espn\w*|bein|nfl|nba|mlb|nhl|ufc|wwe|boxing|football|soccer|f[uú]tbol|dazn|golf|tennis|nascar|motogp|formula|eurosport)\b/i,
  ],
  [
    "docs",
    /\b(document\w*|dokumentation\w*|discovery|history|nat\s?geo|national\s?geographic|science|animals?|smithsonian|nature|earth)\b/i,
  ],
  [
    "movies",
    /\b(movies?|cinema|films?|filme|hbo|cinemax|starz|showtime|tcm|mgm|paramount|pel[ií]culas)\b/i,
  ],
  ["music", /\b(music|musik|m[uú]sica|mtv|vevo|vh1|kerrang|stingray|trace|hits)\b/i],
  [
    "shows",
    /\b(entertain\w*|series|comedy|drama|lifestyle|reality|unterhaltung|bravo|tlc|tnt|fx|amc|classic)\b/i,
  ],
];

const PROGRAMME_KINDS: ReadonlyArray<[Kind, RegExp]> = [
  [
    "kids",
    /\b(kids?|child\w*|kinder\w*|cartoons?|enfants|jeunesse|infantil|animat\w*|anima[cç]i\w*)\b/i,
  ],
  ["news", /\b(news|newscast|nachrichten|noticias|journal|weather|current affairs)\b/i],
  [
    "sports",
    /\b(sports?|deportes|football|soccer|basketball|baseball|hockey|tennis|golf|motorsport|fu(ß|ss)ball|racing)\b/i,
  ],
  ["docs", /\b(document\w*|dokument\w*|doku\w*|nature|science|history|wildlife|educational)\b/i],
  ["movies", /\b(movies?|films?|spielfilm\w*|pel[ií]culas?|cinema)\b/i],
  ["music", /\b(music\w*|musik|m[uú]sica|concert)\b/i],
  [
    "shows",
    /\b(series|serie|shows?|sitcom|soap|drama|comedy|reality|entertainment|unterhaltung|game show|talk)\b/i,
  ],
];

const match = (kinds: ReadonlyArray<[Kind, RegExp]>, text: string | null | undefined) =>
  text ? kinds.find(([, words]) => words.test(text))?.[0] : undefined;

/** The channel's kind: by its group first, since the maker of the list chose that. */
export function channelKind(channel: Pick<IptvChannel, "name" | "group">): Kind {
  return match(CHANNEL_KINDS, channel.group) ?? match(CHANNEL_KINDS, channel.name) ?? "other";
}

export function programmeKind(programme: Pick<EpgProgram, "category">, channel: Kind): Kind {
  return match(PROGRAMME_KINDS, programme.category) ?? channel;
}

export type ChannelLabel = {
  name: string;
  /** "1080p", "HD", "4K". */
  quality: string | null;
  lines: number;
  country: Country | null;
  /** The list says it does not play everywhere or all day. */
  limited: boolean;
};

const QUALITY_LINES: Record<string, number> = {
  "8K": 4320,
  "4K": 2160,
  UHD: 2160,
  FHD: 1080,
  HD: 720,
  SD: 480,
};
const QUALITY = /^(8k|4k|uhd|fhd|hd|sd|\d{3,4}[pi])$/i;
const CODEC = /^(hevc|h\.?26[45]|x26[45]|50fps|60fps)$/i;
const ALSO_WORDS = /^(NO|IN|IT|ME|IS|BE|TO|SO|AM|AT|MY|DO)$/;
const LIMITED = /geo.?block|not 24|offline|blocked/i;

function decorated(name: string): string {
  return name
    .replace(/[ᵁᶠ]?ᴴᴰ/g, (small) => ` ${small.normalize("NFKC")}`)
    .replace(/ᴿᴬᵂ|⁴ᴷ|⁶⁰ᶠᵖˢ/g, (small) => ` ${small.normalize("NFKC")}`)
    .replace(/\b(HD|FHD|UHD|4K|HEVC) RAW\b/g, "$1")
    .replace(/^[\s#*|►▶▷»>•●★◉~_=-]+|[\s#*|►▶▷»>•●★◉~_=-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** "ESPN (United States) (432p)" is ESPN, in 432p, from the United States. */
export function channelLabel(
  channel: Pick<IptvChannel, "name" | "group" | "tvgId" | "attrs">,
): ChannelLabel {
  let country: Country | null = null;
  let quality: string | null = null;
  let limited = false;
  const note = (text: string): boolean => {
    const word = text.trim();
    if (QUALITY.test(word)) {
      quality ??= /\d[pi]$/i.test(word) ? word.toLowerCase() : word.toUpperCase();
      return true;
    }
    if (CODEC.test(word)) return true;
    if (LIMITED.test(word)) return (limited = true);
    const found = countryOfWord(word);
    if (!found) return false;
    country ??= found;
    return true;
  };
  let name = decorated(channel.name.slice(0, 300))
    .replace(/[([{]([^()[\]{}]*)[)\]}]/g, (whole, inside: string) => (note(inside) ? " " : whole))
    .trim();
  // A country in front counts only with a sign behind it, and a dash only after a short code:
  // "IT: Rai 1" and "DE - Kanal", not "It Takes Two", "India - A Love Story" or "France: 24".
  const front = name.match(/^([\p{L}]{2,14})\s*([:|►▶»•▎]|(?<=\s)-(?=\s))\s*(?=\S)/u);
  if (front) {
    const rest = name.slice(front[0].length);
    const dash = front[2] === "-";
    const fits = !dash || (/^[A-Z]{2,3}$/.test(front[1]) && !ALSO_WORDS.test(front[1]));
    const word = countryOfWord(front[1]);
    if (word && fits && /\p{L}/u.test(rest)) {
      country ??= word;
      name = rest;
    }
  }
  for (;;) {
    const last = name.match(/^(.+?)[\s|·-]+(\S+)$/);
    if (!last || !(QUALITY.test(last[2]) || CODEC.test(last[2]))) break;
    note(last[2]);
    name = last[1];
  }
  name = decorated(name);
  if (!country) {
    const id = channel.tvgId?.match(/\.([a-z]{2})(?:@.*)?$/i)?.[1];
    country = detectCountry(channel as IptvChannel) ?? (id ? countryOfWord(id) : null);
  }
  const shown = quality as string | null;
  return {
    name: /[\p{L}\p{N}]/u.test(name) ? name : channel.name.trim(),
    quality: shown,
    lines: shown ? (QUALITY_LINES[shown] ?? (parseInt(shown, 10) || 0)) : 0,
    country,
    limited,
  };
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}+&!]+/gu, "");

/** A channel ready to be shown. */
export type Listed = {
  channel: IptvChannel;
  label: ChannelLabel;
  kind: Kind;
  /** Watched before or a favorite. */
  mine: boolean;
  programmes: readonly EpgProgram[];
};

const guideId = (item: Pick<Listed, "channel">) =>
  item.channel.tvgId?.toLowerCase().replace(/@.*$/, "") || null;

/** The guide of one says what is on the other: nothing speaks against them being one channel. */
function sameGuide(a: Listed, b: Listed): boolean {
  const ids = [guideId(a), guideId(b)];
  return !ids[0] || !ids[1] || ids[0] === ids[1];
}

/** Two stations with one name, such as local ones, show different programmes. */
function oneStation(a: Listed, b: Listed): boolean {
  if (sameGuide(a, b) || !a.programmes.length || !b.programmes.length) return true;
  const shown = new Set(
    a.programmes.slice(0, 40).map((one) => `${one.startMs}|${plain(one.title)}`),
  );
  return b.programmes.slice(0, 40).some((one) => shown.has(`${one.startMs}|${plain(one.title)}`));
}

function better(a: Listed, b: Listed): boolean {
  if (a.mine !== b.mine) return a.mine;
  if (a.label.limited !== b.label.limited) return !a.label.limited;
  return a.label.lines > b.label.lines;
}

/** Both are the same channel: the better stream, with a guide that is its own. */
function join(a: Listed, b: Listed): Listed {
  const [stream, other] = better(b, a) ? [b, a] : [a, b];
  if (stream.programmes.length || !other.programmes.length) return stream;
  return sameGuide(a, b) ? { ...stream, programmes: other.programmes } : other;
}

/**
 * Each channel once, where it first stood, played from its best stream: one this person already
 * watches, then one without a warning in its name, then the sharpest. Equal means the same name
 * and country; one that names no country joins the only country there is.
 */
export function onceEach(list: readonly Listed[]): Listed[] {
  const countries = new Map<string, Set<string>>();
  for (const { label } of list) {
    if (!label.country) continue;
    const name = plain(label.name);
    const known = countries.get(name);
    if (known) known.add(label.country.code);
    else countries.set(name, new Set([label.country.code]));
  }
  const out: Listed[] = [];
  const places = new Map<string, number[]>();
  for (const item of list) {
    const name = plain(item.label.name) || item.channel.id;
    const only = countries.get(name)?.size === 1 ? [...countries.get(name)!][0] : "";
    const key = `${name}|${item.label.country?.code ?? only}`;
    const known = places.get(key) ?? [];
    const at = known.find((place) => oneStation(out[place], item));
    if (at !== undefined) out[at] = join(out[at], item);
    else {
      places.set(key, [...known, out.length]);
      out.push(item);
    }
  }
  return out;
}

/** The names on one page that need their country beside them. */
export function needsCountry(list: readonly Pick<Listed, "label">[]): ReadonlySet<string> {
  const countries = new Map<string, string>();
  const twice = new Set<string>();
  for (const { label } of list) {
    const name = plain(label.name);
    const code = label.country?.code ?? "";
    const known = countries.get(name);
    if (known === undefined) countries.set(name, code);
    else if (known !== code) twice.add(label.name);
  }
  if (twice.size) {
    const plainTwice = new Set([...twice].map(plain));
    for (const { label } of list) if (plainTwice.has(plain(label.name))) twice.add(label.name);
  }
  return twice;
}

const NO_TITLE =
  /^(no (info\w*|data|programme?s?|title|epg|guide)( (info\w*|data|available|found|listings?))*|to be announced|tb[ad]|unknown|n\/?a|off[- ]?air|sign[- ]?off|keine (informationen|angaben|daten)\b.*|programme?|sendepause|[^\p{L}\p{N}]*)$/iu;
const FILLER =
  /^(paid program\w*|infomercials?|teleshopping|teleshop|dauerwerbesendung|home shopping)$/i;
const TOO_LONG = 6 * 3_600_000;

/** False for "No information" and for a guide that only repeats the channel's name. */
export function isProgramme(
  programme: Pick<EpgProgram, "title"> | null,
  label: ChannelLabel,
): boolean {
  const title = programme?.title?.trim();
  if (!title || NO_TITLE.test(title)) return false;
  return plain(title) !== plain(label.name);
}

export type Playing = Listed & {
  current: EpgProgram | null;
  next: EpgProgram | null;
  /** What the programme itself is, which may differ from its channel. */
  shows: Kind;
  /** From 0 to 1. Missing for an entry that fills most of a day. */
  progress: number | null;
};

export function playing(listed: Listed, now: number): Playing {
  const found = findCurrent(listed.programmes as EpgProgram[], now);
  const current = isProgramme(found.current, listed.label) ? found.current : null;
  const next = isProgramme(found.next, listed.label) ? found.next : null;
  const length = current ? current.endMs - current.startMs : 0;
  return {
    ...listed,
    current,
    next,
    shows: current ? programmeKind(current, listed.kind) : listed.kind,
    progress:
      current && length > 0 && length <= TOO_LONG
        ? Math.max(0, Math.min(1, (now - current.startMs) / length))
        : null,
  };
}

/** What follows on that channel, without entries that say nothing. */
export function laterOn(item: Playing, now: number, limit: number): EpgProgram[] {
  const from = item.current?.endMs ?? now;
  const out: EpgProgram[] = [];
  for (const programme of item.programmes) {
    if (programme.startMs < from || !isProgramme(programme, item.label)) continue;
    out.push(programme);
    if (out.length === limit) break;
  }
  return out;
}

const KIND_RANK: Record<Kind, number> = {
  sports: 3,
  movies: 3,
  shows: 2,
  docs: 2,
  kids: 1,
  other: 1,
  music: 0,
  news: 0,
};

function weight(item: Playing, now: number): number {
  if (!item.current) return item.mine ? -20 : -30;
  const { current } = item;
  return (
    (item.mine ? 4 : 0) +
    (current.iconUrl ? 4 : 0) +
    KIND_RANK[item.shows] +
    (current.description ? 1 : 0) +
    (current.endMs - now >= 10 * 60_000 ? 2 : 0) -
    (item.progress === null ? 8 : 0) -
    (FILLER.test(current.title.trim()) ? 12 : 0)
  );
}

const sameProgramme = (item: Playing) =>
  item.current
    ? `${plain(item.current.title) || item.current.title}|${item.current.startMs}`
    : item.channel.id;

/**
 * The programmes for the big picture and the list beside it. No channel name and no programme
 * twice, and no more than two of a kind while there is something else. A channel without a
 * programme only comes after every one that has one.
 */
export function pickLead(items: readonly Playing[], now: number, count: number): Playing[] {
  const ranked = items
    .map((item, at) => ({ item, at, weight: weight(item, now) }))
    .sort((a, b) => b.weight - a.weight || a.at - b.at)
    .map((entry) => entry.item);
  const out: Playing[] = [];
  const names = new Set<string>();
  const kinds = new Map<Kind, number>();
  const take = (strict: boolean) => {
    for (const item of ranked) {
      if (out.length >= count) return;
      const name = plain(item.label.name);
      const programme = sameProgramme(item);
      if (names.has(name) || names.has(programme)) continue;
      if (strict && (!item.current || (kinds.get(item.shows) ?? 0) >= 2)) continue;
      names.add(name).add(programme);
      kinds.set(item.shows, (kinds.get(item.shows) ?? 0) + 1);
      out.push(item);
    }
  };
  take(true);
  take(false);
  // Those let in later must not stand in front of a programme.
  return [...out.filter((item) => item.current), ...out.filter((item) => !item.current)];
}

/** Keeps what is on top until its programme ends, so that nothing changes under the pointer. */
export function keepLead(
  before: readonly Playing[],
  fresh: Playing[],
  items: readonly Playing[],
): Playing[] {
  if (!before.length || (!before[0].current && fresh[0]?.current)) return fresh;
  const byId = new Map(items.map((item) => [item.channel.id, item]));
  const kept = before.map((old) => {
    const item = byId.get(old.channel.id);
    // A place without a programme is free as soon as there is one to show.
    if (item && !item.current && fresh[0]?.current) return null;
    return item &&
      item.current?.startMs === old.current?.startMs &&
      item.current?.title === old.current?.title
      ? item
      : null;
  });
  const used = new Set(
    kept.flatMap((item) => (item ? [item.channel.id, sameProgramme(item)] : [])),
  );
  const spare = fresh.filter(
    (item) => !used.has(item.channel.id) && !used.has(sameProgramme(item)),
  );
  const out = kept.map((item) => item ?? spare.shift()).filter((item): item is Playing => !!item);
  while (out.length < fresh.length && spare.length) out.push(spare.shift()!);
  return [...out.filter((item) => item.current), ...out.filter((item) => !item.current)];
}

export type KindRow = { kind: Kind; items: Playing[] };

/** One row for each kind that has at least three programmes on. */
export function kindRows(items: readonly Playing[], limit = 24, least = 3): KindRow[] {
  const rows = new Map<Kind, Playing[]>(KINDS.map((kind) => [kind, []]));
  const seen = new Set<string>();
  for (const item of items) {
    if (!item.current) continue;
    const key = sameProgramme(item);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.get(item.shows)!.push(item);
  }
  // Too few for a row of their own are not lost.
  const rest = rows.get("other")!;
  for (const [kind, list] of rows)
    if (kind !== "other" && list.length < least) rest.push(...list.splice(0));
  return [...rows]
    .filter(([kind, list]) => list.length >= (kind === "other" ? 1 : least))
    .map(([kind, list]) => ({
      kind,
      items: [
        ...list.filter((item) => !FILLER.test(item.current!.title.trim())),
        ...list.filter((item) => FILLER.test(item.current!.title.trim())),
      ].slice(0, limit),
    }));
}

export type Soon = { item: Playing; programme: EpgProgram };

/** What begins within the hour, soonest first. Another part of what is on is not news. */
export function startingSoon(items: readonly Playing[], now: number, limit: number): Soon[] {
  const seen = new Set<string>();
  const found: Array<Soon & { rank: number }> = [];
  items.forEach((item, at) => {
    const programme = item.next;
    if (!programme || programme.startMs <= now || programme.startMs - now > 3_600_000) return;
    const title = plain(programme.title) || programme.title;
    if (seen.has(title) || (item.current && plain(item.current.title) === title)) return;
    if (FILLER.test(programme.title.trim())) return;
    seen.add(title);
    const kind = programmeKind(programme, item.kind);
    found.push({ item, programme, rank: (item.mine ? 4 : 0) + KIND_RANK[kind] - at / 10_000 });
  });
  return found
    .sort((a, b) => b.rank - a.rank)
    .slice(0, limit)
    .sort((a, b) => a.programme.startMs - b.programme.startMs)
    .map(({ item, programme }) => ({ item, programme }));
}

/** Said to be for children, or nothing said at all. */
const forChildren = (programme: Pick<EpgProgram, "category">) =>
  !programme.category?.trim() || match(PROGRAMME_KINDS, programme.category) === "kids";

/** On a child's profile only children's channels are put forward, and only such programmes. */
export function forChild(items: readonly Playing[]): Playing[] {
  return items
    .filter((item) => item.kind === "kids" && (!item.current || forChildren(item.current)))
    .map((item) => ({
      ...item,
      next: item.next && forChildren(item.next) ? item.next : null,
      programmes: item.programmes.filter(forChildren),
    }));
}

type Game = { state: "pre" | "in" | "post"; startMs: number; dateOnly?: string; savedAt?: number };

/** Games that are on or still to come today. Finished ones are for the Sports page. */
export function gamesToday<T extends Game>(games: readonly T[], now: number): T[] {
  const today = new Date(now);
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const live = (game: T) => game.state === "in" && game.savedAt === undefined;
  return games
    .filter(
      (game) =>
        live(game) ||
        (game.state === "pre" &&
          (game.dateOnly !== undefined
            ? game.dateOnly === day
            : new Date(game.startMs).toDateString() === today.toDateString())),
    )
    .sort((a, b) => Number(live(b)) - Number(live(a)) || a.startMs - b.startMs);
}

export type ChannelIndex = ReadonlyMap<Kind, readonly IptvChannel[]>;

/** All channels by kind, in the order of the list. Done once for a list. */
export function indexKinds(channels: readonly IptvChannel[]): ChannelIndex {
  const out = new Map<Kind, IptvChannel[]>(KINDS.map((kind) => [kind, []]));
  const groups = new Map<string, Kind | "junk" | null>();
  for (const channel of channels) {
    const group = channel.group ?? "";
    let kind = groups.get(group);
    if (kind === undefined) {
      kind = group && isJunkGroup(group) ? "junk" : (match(CHANNEL_KINDS, group) ?? null);
      groups.set(group, kind);
    }
    if (kind === "junk" || isJunk(channel.name)) continue;
    out.get(kind ?? match(CHANNEL_KINDS, channel.name) ?? "other")!.push(channel);
  }
  return out;
}

const WITH_GUIDE = 40;
const WITHOUT_GUIDE = 12;
/** Channels whose programmes are looked for by name, which costs more. */
const ASKED_BY_NAME = 240;
/** A guide full of old programmes is not read to its end. */
const TRIES = 400;

/**
 * The few hundred channels the page works with: this person's own first, then for each kind the
 * first ones with a guide and a few without.
 */
export function gather(params: {
  index: ChannelIndex;
  mine: readonly IptvChannel[];
  hasGuide: (channel: IptvChannel) => boolean;
  programmesOf: (channel: IptvChannel) => readonly EpgProgram[] | undefined;
  now?: number;
}): Listed[] {
  const { index, mine, hasGuide, programmesOf, now = Date.now() } = params;
  const goesOn = (programmes: readonly EpgProgram[] | undefined) =>
    !!programmes?.length && programmes[programmes.length - 1].endMs > now;
  const listed: Listed[] = [];
  const seen = new Set<string>();
  const add = (
    channel: IptvChannel,
    kind: Kind,
    own: boolean,
    programmes = programmesOf(channel) ?? [],
  ) => {
    seen.add(channel.id);
    listed.push({ channel, label: channelLabel(channel), kind, mine: own, programmes });
  };
  for (const channel of mine)
    if (!seen.has(channel.id) && !isJunkGroup(channel.group ?? "") && !isJunk(channel.name))
      add(channel, channelKind(channel), true);
  const without: Array<[IptvChannel, Kind]> = [];
  for (const [kind, channels] of index) {
    let full = 0;
    let empty = 0;
    let tries = TRIES;
    let names = Math.ceil(ASKED_BY_NAME / KINDS.length);
    for (const channel of channels) {
      if (full >= WITH_GUIDE) break;
      if (seen.has(channel.id)) continue;
      let programmes: readonly EpgProgram[] | undefined;
      if (hasGuide(channel)) {
        if ((tries -= 1) >= 0) programmes = programmesOf(channel);
      } else if (names > 0) {
        names -= 1;
        programmes = programmesOf(channel);
      }
      if (goesOn(programmes)) {
        add(channel, kind, false, programmes);
        full += 1;
      } else if (empty < WITHOUT_GUIDE) {
        without.push([channel, kind]);
        empty += 1;
      } else if (tries <= 0 && names <= 0) break;
    }
  }
  for (const [channel, kind] of without) if (!seen.has(channel.id)) add(channel, kind, false, []);
  return onceEach(listed);
}

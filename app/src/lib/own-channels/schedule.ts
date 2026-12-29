// A channel made from the person's own titles. What runs when is worked out from what is saved and
// the time alone, never from what this device did, so every device with the channel shows the same
// minute of the same title. All times are UTC milliseconds: a time zone or a clock change only
// alters how a time is written on screen.

/** Short names: a channel travels between devices in one value of at most 64 KB. */
export type OwnItem = {
  i: string;
  t: "movie" | "series";
  n: string;
  /** Poster, left out when it can be told from the id. */
  p?: string;
  /** Minutes. */
  m: number;
  /** The minutes are a guess: nobody says how long it is. */
  g?: 1;
  /** Season and how many of its episodes there are. */
  e?: [number, number][];
  /** The episode this show goes on with, when the channel was changed while it ran. */
  o?: number;
};

export type OwnOrder = "mixed" | "order";

/** From `since` on this is what runs, until a later one begins. */
export type Lineup = {
  since: number;
  order: OwnOrder;
  items: OwnItem[];
  /** Where in the order it starts, in minutes. */
  from?: number;
  /** When the titles were last looked up. */
  made?: number;
};

export type OwnSource =
  | { kind: "titles" }
  | { kind: "list"; list: string }
  | { kind: "watchlist" }
  | { kind: "favorites" };

export type OwnChannel = {
  id: string;
  name: string;
  seed: number;
  /** What is watched on it counts as watched and goes to Continue Watching. */
  count: boolean;
  source: OwnSource;
  /** Marks what the source held when it was last read. */
  seen?: string;
  lineups: Lineup[];
  /** When a person or a follow-up last changed it. */
  at: number;
};

export type Slot = {
  start: number;
  end: number;
  item: OwnItem;
  season?: number;
  episode?: number;
};

export const MAX_TITLES = 100;
export const MAX_CHANNELS = 12;
const MAX_MINUTES = 600;
const MAX_SEASONS = 80;
const MAX_EPISODES = 5000;
const MAX_REPEATS = 6;
const MINUTE = 60_000;

export const episodesOf = (item: OwnItem): number =>
  item.t === "movie" ? 1 : (item.e ?? []).reduce((sum, [, count]) => sum + count, 0);

function episodeAt(item: OwnItem, index: number): { season: number; episode: number } {
  let left = index;
  for (const [season, count] of item.e ?? []) {
    if (left < count) return { season, episode: left + 1 };
    left -= count;
  }
  return { season: 1, episode: 1 };
}

/** Same numbers on every device (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(all: T[], seed: number): T[] {
  const out = [...all];
  const next = random(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const mix = (seed: number, a: number, b: number): number =>
  (Math.imul(seed ^ Math.imul(a + 1, 0x9e3779b1), 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35)) >>> 0;

type Entry = { item: OwnItem; nth: number };

/** One round of a mixed channel: every film once, every show once in each part of it. */
class Mixed {
  readonly films: OwnItem[];
  readonly shows: OwnItem[];
  readonly parts: number;
  readonly minutes: number;
  private readonly seed: number;
  private rounds = new Map<number, Entry[]>();

  constructor(items: OwnItem[], seed: number) {
    this.seed = seed;
    this.films = items.filter((item) => item.t === "movie");
    this.shows = items.filter((item) => item.t === "series");
    this.parts = this.shows.length
      ? Math.min(MAX_REPEATS, Math.max(1, Math.ceil(this.films.length / this.shows.length)))
      : 1;
    const sum = (all: OwnItem[]) => all.reduce((total, item) => total + item.m, 0);
    this.minutes = sum(this.films) + sum(this.shows) * this.parts;
  }

  private plain(round: number, part: number, films: OwnItem[]): OwnItem[] {
    const from = Math.floor((films.length * part) / this.parts);
    const to = Math.floor((films.length * (part + 1)) / this.parts);
    return shuffled([...this.shows, ...films.slice(from, to)], mix(this.seed, round, part));
  }

  round(round: number): Entry[] {
    const known = this.rounds.get(round);
    if (known) return known;
    const films = shuffled(this.films, mix(this.seed, round, 97));
    // Changing the first two places never touches the last of a part, so the one before can be
    // worked out alone.
    let last: string | undefined;
    if (round > 0) {
      const before = shuffled(this.films, mix(this.seed, round - 1, 97));
      last = this.plain(round - 1, this.parts - 1, before).at(-1)?.i;
    }
    const out: Entry[] = [];
    for (let part = 0; part < this.parts; part++) {
      const items = this.plain(round, part, films);
      if (items.length > 2 && items[0].i === last) [items[0], items[1]] = [items[1], items[0]];
      last = items.at(-1)?.i;
      for (const item of items) out.push({ item, nth: round * this.parts + part });
    }
    if (this.rounds.size > 40) this.rounds.clear();
    this.rounds.set(round, out);
    return out;
  }
}

type Plan = { minutes: number; items: OwnItem[]; mixed: Mixed | null };
const plans = new WeakMap<Lineup, { seed: number; plan: Plan }>();

function planOf(lineup: Lineup, seed: number): Plan {
  const held = plans.get(lineup);
  if (held?.seed === seed) return held.plan;
  const items = lineup.items.filter((item) => item.m > 0 && episodesOf(item) > 0);
  const mixed = lineup.order === "mixed" ? new Mixed(items, seed) : null;
  const plan = {
    items,
    mixed,
    minutes: mixed?.minutes ?? items.reduce((total, item) => total + item.m * episodesOf(item), 0),
  };
  plans.set(lineup, { seed, plan });
  return plan;
}

/** The slots of one lineup that touch `from`…`to`, as if no other one followed. */
function* running(
  lineup: Lineup,
  seed: number,
  from: number,
  to: number,
  since = lineup.since,
): Generator<Slot & { nth: number }> {
  const { minutes, items, mixed } = planOf(lineup, seed);
  if (minutes <= 0) return;
  const zero = lineup.since - (lineup.from ?? 0) * MINUTE;
  const length = minutes * MINUTE;
  const wanted = Math.max(from, since);
  for (let round = Math.floor((wanted - zero) / length); ; round++) {
    let at = zero + round * length;
    if (at >= to) return;
    if (mixed) {
      for (const { item, nth } of mixed.round(round)) {
        const start = at;
        at += item.m * MINUTE;
        if (start >= to) return;
        if (at <= wanted) continue;
        const count = episodesOf(item);
        const index = ((((item.o ?? 0) + nth) % count) + count) % count;
        yield {
          start,
          end: at,
          item,
          nth: index,
          ...(item.t === "series" && episodeAt(item, index)),
        };
      }
      continue;
    }
    for (const item of items) {
      const each = item.m * MINUTE;
      const count = episodesOf(item);
      const end = at + each * count;
      for (let nth = Math.max(0, Math.floor((wanted - at) / each)); nth < count; nth++) {
        const start = at + nth * each;
        if (start >= to) return;
        yield {
          start,
          end: start + each,
          item,
          nth,
          ...(item.t === "series" && episodeAt(item, nth)),
        };
      }
      at = end;
    }
  }
}

/** Before the first one that is it too: the device that made it may have had a clock that runs ahead. */
export function lineupAt(channel: OwnChannel, at: number): Lineup | null {
  let found: Lineup | null = channel.lineups[0] ?? null;
  for (const lineup of channel.lineups) if (lineup.since <= at) found = lineup;
  return found;
}

export function slotsBetween(channel: OwnChannel, from: number, to: number): Slot[] {
  const out: Slot[] = [];
  channel.lineups.forEach((lineup, index) => {
    const until = channel.lineups[index + 1]?.since ?? Infinity;
    const since = index === 0 ? -Infinity : lineup.since;
    for (const { nth: _, ...slot } of running(
      lineup,
      channel.seed,
      from,
      Math.min(to, until),
      since,
    ))
      out.push(slot.end > until ? { ...slot, end: until } : slot);
  });
  return out;
}

export const slotAt = (channel: OwnChannel, at: number): Slot | null =>
  slotsBetween(channel, at, at + 1)[0] ?? null;

export const slotAfter = (channel: OwnChannel, slot: { end: number }): Slot | null =>
  slotAt(channel, slot.end);

/**
 * The lineup for changed titles. It begins when what runs at `now` is over, and every show goes on
 * with the episode after the last one it had.
 */
export function carryOver(
  channel: OwnChannel,
  now: number,
  next: Pick<Lineup, "order" | "items">,
): Lineup {
  const lineup = lineupAt(channel, now);
  const slot = slotAt(channel, now);
  const plain = { since: now, made: now, ...next };
  if (!lineup || !slot) return plain;
  const since = slot.end;
  const { mixed } = planOf(lineup, channel.seed);
  /** The episode each show would have had next. */
  const goesOn = new Map<string, number>();
  if (mixed) {
    const length = mixed.minutes * MINUTE;
    const zero = lineup.since - (lineup.from ?? 0) * MINUTE;
    const round = Math.floor((slot.start - zero) / length);
    for (const show of mixed.shows) goesOn.set(show.i, (show.o ?? 0) + round * mixed.parts);
    let at = zero + round * length;
    for (const { item } of mixed.round(round)) {
      if (at > slot.start) break;
      if (item.t === "series") goesOn.set(item.i, goesOn.get(item.i)! + 1);
      at += item.m * MINUTE;
    }
  }
  const current = running(lineup, channel.seed, slot.start, slot.start + 1, -Infinity).next().value;
  if (!mixed && current?.item.t === "series") goesOn.set(current.item.i, current.nth + 1);
  const items = next.items.map((was) => {
    const item = { ...was };
    delete item.o;
    const nth = (goesOn.get(item.i) ?? 0) % Math.max(1, episodesOf(item));
    return next.order === "mixed" && item.t === "series" && nth > 0 ? { ...item, o: nth } : item;
  });
  let from = 0;
  if (next.order === "order" && current) {
    let before = 0;
    for (const item of items) {
      const count = episodesOf(item);
      if (item.i === current.item.i)
        from = before + item.m * Math.min(count, item.t === "movie" ? 1 : current.nth + 1);
      before += item.m * count;
    }
    if (from >= before) from = 0;
  }
  return { since, made: now, order: next.order, items, ...(from > 0 && { from }) };
}

const text = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";
const whole = (value: unknown, min: number, max: number): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : null;

function cleanItem(value: unknown): OwnItem | null {
  const row = value as Partial<OwnItem> | null;
  if (!row || typeof row !== "object") return null;
  const id = text(row.i, 200);
  const minutes = whole(row.m, 1, MAX_MINUTES);
  if (!id || !minutes || (row.t !== "movie" && row.t !== "series")) return null;
  const item: OwnItem = { i: id, t: row.t, n: text(row.n, 200) || id, m: minutes };
  if (typeof row.p === "string" && /^https:\/\/[^\s"'()]+$/.test(row.p) && row.p.length < 400)
    item.p = row.p;
  if (row.g === 1) item.g = 1;
  if (row.t === "series") {
    let left = MAX_EPISODES;
    const seasons: [number, number][] = [];
    for (const one of Array.isArray(row.e) ? row.e.slice(0, MAX_SEASONS) : []) {
      const season = whole(one?.[0], 0, 10_000);
      const count = whole(one?.[1], 1, MAX_EPISODES);
      if (season === null || !count || left <= 0) continue;
      seasons.push([season, Math.min(left, count)]);
      left -= count;
    }
    if (!seasons.length) return null;
    item.e = seasons;
    const goesOn = whole(row.o, 1, MAX_EPISODES);
    if (goesOn) item.o = goesOn;
  }
  return item;
}

export function cleanItems(values: unknown): OwnItem[] {
  const out = new Map<string, OwnItem>();
  for (const value of Array.isArray(values) ? values : []) {
    const item = cleanItem(value);
    if (item && !out.has(item.i)) out.set(item.i, item);
    if (out.size === MAX_TITLES) break;
  }
  return [...out.values()];
}

function cleanSource(value: unknown): OwnSource {
  const source = value as { kind?: string; list?: string } | null;
  if (source?.kind === "watchlist" || source?.kind === "favorites") return { kind: source.kind };
  if (source?.kind === "list" && text(source.list, 200))
    return { kind: "list", list: text(source.list, 200) };
  return { kind: "titles" };
}

/** What is stored or came from another device, or null when it is no channel. */
export function cleanChannel(value: unknown): OwnChannel | null {
  const row = value as Partial<OwnChannel> | null;
  if (!row || typeof row !== "object" || !Array.isArray(row.lineups)) return null;
  const id = text(row.id, 40);
  if (!/^[a-z0-9]{4,40}$/.test(id)) return null;
  const time = (at: unknown) => whole(at, 1, 8_640_000_000_000_000);
  const lineups: Lineup[] = [];
  for (const one of row.lineups.slice(-4)) {
    const since = time(one?.since);
    if (!since || since <= (lineups.at(-1)?.since ?? 0)) continue;
    const from = whole(one.from, 1, Number.MAX_SAFE_INTEGER);
    const made = time(one.made);
    lineups.push({
      since,
      order: one.order === "order" ? "order" : "mixed",
      items: cleanItems(one.items),
      ...(from && { from }),
      ...(made && { made }),
    });
  }
  if (!lineups.length) return null;
  const seen = text(row.seen, 40);
  return {
    id,
    name: text(row.name, 60) || "TV",
    seed: whole(row.seed, 0, 0xffffffff) ?? 1,
    count: row.count === true,
    source: cleanSource(row.source),
    ...(seen && { seen }),
    lineups,
    at: time(row.at) ?? 1,
  };
}

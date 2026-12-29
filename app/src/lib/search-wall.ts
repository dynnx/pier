import type { Meta } from "@/lib/cinemeta";

/** The space between two pictures, on the wall and among the results. */
export const WALL_GAP = 14;
/** How far the slow drift moves a column. */
export const WALL_DRIFT = 36;

export type TileShape = "poster" | "square" | "wide";

/** A title this computer already knows, with where it is known from. */
export type WallTitle = {
  id: string;
  kind: "title" | "manga" | "book";
  name: string;
  poster?: string;
  wide?: string;
  meta?: Meta;
  /** The ids other places have for it. */
  ids?: string[];
  /** The episode to go on with. */
  next?: { season: number; episode: number };
  from?: "continue" | "list" | "computer" | "reading" | "book";
};

type WallColumn = {
  x: number;
  y: number;
  width: number;
  slots: { shape: TileShape; height: number }[];
};

/** A name without accents, capitals and signs, to compare it with what was typed. */
export const foldName = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

type Known = { key: string; year?: string; /** Every other id it is known by. */ ids?: string[] };
/** Where an id comes from: `tt`, `tmdb`, `kitsu`… */
const origin = (key: string) => key.match(/^[a-z]+/)?.[0];
const idsOf = (one: Known) => [one.key, ...(one.ids ?? [])];
/** Titles with one name can still be two: their years differ, or one place has an id for each. */
const canBeOne = (a: Known, b: Known) => {
  const [ours, theirs] = [idsOf(a), idsOf(b)];
  if (ours.some((id) => theirs.includes(id))) return true;
  if (a.year && b.year && a.year !== b.year) return false;
  return !ours.some((id) => theirs.some((other) => origin(id) === origin(other)));
};
/** With one name and kind it takes an id or the year to be sure. In doubt they are two. */
const isOne = (a: Known, b: Known) =>
  canBeOne(a, b) && (idsOf(a).some((id) => idsOf(b).includes(id)) || (!!a.year && a.year === b.year));
export const yearOf = (meta?: Meta) => meta?.releaseInfo?.match(/\d{4}/)?.[0];

/**
 * Every known title once, in the order given, without what this person may not see. `loose` is for
 * the wall, where a title that is probably there already is left out.
 */
export function wallPool(
  groups: WallTitle[][],
  allowed: (one: WallTitle) => boolean,
  loose = false,
): WallTitle[] {
  const same = loose ? canBeOne : isOne;
  const seen = new Set<string>();
  const named = new Map<string, Known[]>();
  const pool: WallTitle[] = [];
  for (const one of groups.flat()) {
    const id = `${one.kind}|${one.id}`;
    if (!one.name || seen.has(id) || !allowed(one)) continue;
    // A film and a show can have one name too.
    const name = `${one.kind}|${one.meta ? one.meta.type === "movie" : ""}|${foldName(one.name)}`;
    const alike = named.get(name) ?? [];
    const now = { key: one.id, year: yearOf(one.meta), ids: one.ids };
    if (alike.some((other) => one.kind !== "title" || same(other, now))) continue;
    seen.add(id);
    named.set(name, [...alike, now]);
    pool.push(one);
  }
  return pool;
}

/** Width, how far the column starts above the top, and its shapes: poster, square or wide. */
const PATTERN: [number, number, string][] = [
  [176, -96, "ppspp"],
  [330, -60, "wwwwww"],
  [176, -150, "psppsp"],
  [330, -90, "wwwwww"],
  [176, -126, "ppspp"],
  [176, -64, "ppspp"],
];
const RATIO: Record<TileShape, number> = { poster: 1.5, square: 1, wide: 9 / 16 };
const SHAPE: Record<string, TileShape> = { p: "poster", s: "square", w: "wide" };

/** Fixed places for the wall behind the empty search field, enough to fill the window. */
export function wallColumns(width: number, height: number): WallColumn[] {
  const scale = Math.min(1.3, Math.max(0.8, width / 1384));
  const columns: WallColumn[] = [];
  let x = 0;
  for (let i = 0; x < width; i++) {
    const [w, up, shapes] = PATTERN[i % PATTERN.length];
    const column: WallColumn = { x, y: up, width: Math.round(w * scale), slots: [] };
    let bottom = up;
    for (let k = 0; bottom < height + WALL_DRIFT + WALL_GAP; k++) {
      const shape = SHAPE[shapes[k % shapes.length]];
      const tall = Math.round(column.width * RATIO[shape]);
      column.slots.push({ shape, height: tall });
      bottom += tall + WALL_GAP;
    }
    columns.push(column);
    x += column.width + WALL_GAP;
  }
  return columns;
}

/**
 * Puts titles in empty places. A place that has one keeps it for as long as Search is open, so
 * nothing changes under the mouse. With `repeat` (all sources have answered) a good number of
 * titles may come back further away, so the wall has no gaps.
 */
export function fillWall(
  before: (WallTitle | null)[],
  columns: WallColumn[],
  pool: WallTitle[],
  repeat: boolean,
): (WallTitle | null)[] {
  const places = columns.flatMap((column, c) =>
    column.slots.map((slot, row) => ({ c, row, shape: slot.shape })),
  );
  const filled = places.map((_, i) => before[i] ?? null);
  const uses = new Map<string, number>();
  const inColumn = columns.map(() => new Set<string>());
  const put = (i: number, one: WallTitle) => {
    filled[i] = one;
    uses.set(one.id, (uses.get(one.id) ?? 0) + 1);
    inColumn[places[i].c].add(one.id);
  };
  filled.forEach((one, i) => one && put(i, one));
  const fits = (one: WallTitle, shape: TileShape) =>
    shape === "wide" ? !!one.wide : !!one.poster;
  // The outer columns are the ones not under the field, so they get their pictures first.
  const middle = (columns.length - 1) / 2;
  const order = places
    .map((_, i) => i)
    .sort(
      (a, b) =>
        places[a].row - places[b].row ||
        Math.abs(places[b].c - middle) - Math.abs(places[a].c - middle),
    );
  const most = repeat && pool.length >= 12 ? 9 : 1;
  for (let round = 0; round < most; round++) {
    for (const i of order) {
      if (filled[i]) continue;
      const { c, shape } = places[i];
      const near = [inColumn[c - 1], inColumn[c], inColumn[c + 1]];
      const one = pool.find(
        (t) =>
          fits(t, shape) && (uses.get(t.id) ?? 0) <= round && !near.some((set) => set?.has(t.id)),
      );
      if (one) put(i, one);
    }
  }
  if (repeat) {
    // What has no picture for any place shows its name.
    const left = pool.filter((one) => !uses.has(one.id));
    for (const i of order) {
      if (left.length === 0) break;
      if (!filled[i]) put(i, left.shift()!);
    }
  }
  if (most > 1) {
    // Few wide pictures: rather a poster cut to the place, or the same one nearby, than a gap.
    for (const i of order) {
      if (filled[i]) continue;
      const { c } = places[i];
      const near = [inColumn[c - 1], inColumn[c], inColumn[c + 1]];
      const free = pool.filter((t) => !near.some((set) => set?.has(t.id)));
      const one = free.sort((a, b) => (uses.get(a.id) ?? 0) - (uses.get(b.id) ?? 0))[0];
      if (one) put(i, one);
    }
  }
  return filled;
}

/** Titles this computer knows whose words start with every typed word, the closest name first. */
export function libraryMatches(query: string, pool: WallTitle[], most = 6): WallTitle[] {
  const typed = foldName(query);
  if (!typed) return [];
  const parts = typed.split(" ");
  return pool
    .map((one, at) => ({ one, at, name: foldName(one.name) }))
    .filter(({ name }) => {
      const words = name.split(" ");
      return parts.every((part) => words.some((word) => word.startsWith(part)));
    })
    .map((hit) => ({
      ...hit,
      rank: hit.name === typed ? 0 : hit.name.startsWith(typed) ? 1 : 2,
    }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .slice(0, most)
    .map((hit) => hit.one);
}

/** How many letters must be changed, added, left out or swapped with the next one. */
function mistakes(a: string, b: string): number {
  let two: number[] = [];
  let one = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let k = 1; k <= b.length; k++) {
      const same = a[i - 1] === b[k - 1] ? 0 : 1;
      row[k] = Math.min(one[k] + 1, row[k - 1] + 1, one[k - 1] + same);
      if (i > 1 && k > 1 && a[i - 1] === b[k - 2] && a[i - 2] === b[k - 1])
        row[k] = Math.min(row[k], two[k - 2] + 1);
    }
    two = one;
    one = row;
  }
  return one[b.length];
}

/** Known titles a mistyped search most likely meant. */
export function didYouMean(query: string, pool: WallTitle[], most = 3): WallTitle[] {
  const typed = foldName(query).slice(0, 60);
  const latin = /^[\p{Script=Latin}\p{N} ]+$/u.test(typed);
  if (typed.length < (latin ? 3 : 2)) return [];
  const count = typed.split(" ").length;
  return pool
    .map((one, at) => {
      const words = foldName(one.name).split(" ");
      // The whole name, or as many of its words as were typed: "lantrn" means "Lantern Bay".
      const parts = [words.join(" ")];
      for (let i = 0; i + count <= words.length && count < words.length; i++)
        parts.push(words.slice(i, i + count).join(" "));
      let share = 1;
      for (const [i, part] of parts.entries()) {
        if (Math.abs(part.length - typed.length) > 4) continue;
        const wrong = mistakes(typed, part.slice(0, 80)) / Math.max(typed.length, part.length);
        share = Math.min(share, wrong + (i > 1 ? 0.02 : 0));
      }
      return { one, at, share };
    })
    .filter((hit) => hit.share <= 0.34)
    .sort((a, b) => a.share - b.share || a.at - b.at)
    .slice(0, most)
    .map((hit) => hit.one);
}

/** The key belongs to a word that is being put together. Safari only says so with 229. */
export const isComposing = (e: { isComposing: boolean; keyCode: number }) =>
  e.isComposing || e.keyCode === 229;

/** One Escape is one step: out of a person or collection, then the words away, then Search. */
export function escapeStep(at: { depth: number; query: string }): "back" | "clear" | "close" {
  if (at.depth > 0) return "back";
  return at.query ? "clear" : "close";
}

/** Whether the wall stands still. What a browser does not tell counts as good enough. */
export function calmWall(computer: {
  cores?: number;
  memory?: number;
  saveData?: boolean;
  reduced?: boolean;
}): boolean {
  return (
    !!computer.reduced ||
    !!computer.saveData ||
    (computer.cores ?? 8) < 4 ||
    (computer.memory ?? 8) < 4
  );
}

/** One of each kind in turn, so no kind has to wait for the end of another. */
export function interleave<T>(groups: T[][]): T[] {
  const out: T[] = [];
  const longest = Math.max(0, ...groups.map((group) => group.length));
  for (let i = 0; i < longest; i++) for (const group of groups) if (i < group.length) out.push(group[i]);
  return out;
}

/** Adds new results at the end. The ones on screen keep their place and shape. */
export function appendTiles<T extends { key: string; shape: TileShape }>(
  before: T[],
  next: T[],
): T[] {
  const fresh = new Map(next.map((one) => [one.key, one]));
  const kept = before.map((one) => {
    const now = fresh.get(one.key);
    fresh.delete(one.key);
    return now ? { ...now, shape: one.shape } : one;
  });
  return [...kept, ...fresh.values()];
}

/** What the results page shows. `twin` is the same for one title from two places. */
export type Stand<T> = { scope: string; composed: boolean; hero: T | null; tiles: T[] };

type Told = Known & {
  twin: string;
  wide?: string;
  overview?: string;
  /** They are in the middle of it, and only this id knows where. */
  going?: boolean;
};
/** One title from two places. A remake has the name too, but not the year or the id. */
const isTwin = (a: Told, b: Told) =>
  a.key === b.key ||
  (a.twin === b.twin &&
    (a.twin.startsWith("title|")
      ? isOne(a, b)
      : !(a.year && b.year && a.year !== b.year)));

/** Its own picture and words, or the other one's where it has none. */
const withArt = <T extends Told>(one: T, other: T): T => ({
  ...one,
  wide: one.wide ?? other.wide,
  overview: one.overview ?? other.overview,
});

/**
 * TMDB ids of found titles that may be one with a title of theirs, when only the other id would
 * tell. Few of them, as each takes a request.
 */
export function unsureIds(known: Told[], found: Told[]): string[] {
  const ids = new Set<string>();
  for (const mine of known)
    for (const one of found)
      if (
        mine.twin === one.twin &&
        one.twin.startsWith("title|") &&
        canBeOne(mine, one) &&
        !isOne(mine, one)
      )
        for (const id of [mine.key, one.key]) if (/^tmdb:(movie|tv):\d/.test(id)) ids.add(id);
  return [...ids].slice(0, 6);
}

/**
 * One step of the results page. Titles from this computer show at once; what is found online
 * comes when enough has answered (`ready`), and from then on only at the end. While the next word
 * is typed the last results stay.
 */
export function stepResults<T extends Told & { shape: TileShape }>(
  before: Stand<T> | null,
  now: {
    scope: string;
    known: T[];
    found: T[];
    top: T | null;
    ready: boolean;
    done: boolean;
    /** The mouse or the keyboard is on the best match. */
    held: boolean;
  },
): Stand<T> {
  const same = before?.scope === now.scope ? before : null;
  if (!same && before && !now.ready && (before.hero || before.tiles.length > 0)) return before;
  const composed = !!same?.composed || now.ready;
  const old = same?.hero ?? null;
  // Their own copy of the best match knows the episode to go on with, so it stays the large one.
  const best = now.top;
  // In doubt too: what they are watching keeps its "Resume", and the other one gets a tile.
  const going =
    best &&
    (now.known.find((one) => one.going && isTwin(one, best)) ??
      now.known.find((one) => one.going && one.twin === best.twin && canBeOne(one, best)));
  const top = !going || going.key === best.key ? best : isTwin(going, best) ? withArt(going, best) : going;
  const online = !best || now.found.some((one) => one.key === best.key) ? now.found : [best, ...now.found];
  let hero = old;
  if (!(old && now.held)) {
    // Their own title, or the first one found, is the best match until a better one is found.
    hero =
      (composed ? top : null) ??
      old ??
      now.known[0] ??
      (composed ? now.found[0] : undefined) ??
      null;
  }
  if (hero && hero === old) {
    const again = [...now.known, ...now.found].find((one) => one.key === hero!.key);
    if (again) hero = withArt(again, hero);
  }

  // The best match was a tile already: it and the one that was large change places.
  let there = same?.tiles ?? [];
  if (hero && old && hero.key !== old.key) {
    const best = hero;
    const byKey = there.findIndex((one) => one.key === best.key);
    const at = byKey >= 0 ? byKey : there.findIndex((one) => isTwin(one, best));
    if (at >= 0)
      there = there.map((one, i) => (i === at ? { ...old, shape: one.shape } : one));
  }

  let known = now.known.filter((one) => !hero || !isTwin(one, hero));
  let found: T[] = [];
  if (composed) {
    found = online.filter((one) => one.key !== hero?.key);
    // Their own title is large already: the same one found online is not a second tile.
    if (hero && now.known.some((one) => one.key === hero.key)) {
      const again = found.findIndex((one) => isTwin(hero, one));
      if (again >= 0) found.splice(again, 1);
    }
    known = known.map((mine) => {
      const byKey = found.findIndex((one) => one.key === mine.key);
      const at = byKey >= 0 ? byKey : found.findIndex((one) => isTwin(mine, one));
      const [same] = at >= 0 ? found.splice(at, 1) : [];
      // The library has the poster only; the one found online brings the wide picture.
      return same ? withArt(mine, same) : mine;
    });
  }
  return {
    scope: now.scope,
    composed,
    hero,
    tiles: appendTiles(there, [...known, ...found]),
  };
}

/** The most columns when the page is laid out with so few tiles: in a large window they are larger. */
export const columnsFor = (tiles: number) => (tiles <= 2 ? 5 : tiles <= 8 ? 7 : 12);

export type Box = { x: number; y: number; w: number; h: number };

/**
 * Places results in columns, each in the lowest one. A place depends only on the tiles before it,
 * so more results never move what is there. A wide picture takes two columns when two neighbours
 * end at the same height, and one column otherwise. `closed` is for the end of a search: tiles at
 * the edge grow right and down until the block has no hole, and none changes its corner. `most`
 * is the most columns, see `columnsFor`.
 */
export function mosaic(
  width: number,
  shapes: TileShape[],
  hero: boolean,
  closed = false,
  most = 12,
): { hero: Box | null; tiles: Box[]; height: number } {
  const count = Math.min(most, Math.max(2, Math.round(width / 218)));
  const w = (width - WALL_GAP * (count - 1)) / count;
  const left = (c: number) => c * (w + WALL_GAP);
  const across = (n: number) => n * w + (n - 1) * WALL_GAP;
  const bottom = Array.from({ length: count }, () => 0);
  const spans: [first: number, count: number][] = [];
  let top: Box | null = null;
  if (hero) {
    const span = count <= 3 ? count : count <= 5 ? 3 : count <= 8 ? 4 : 5;
    top = { x: 0, y: 0, w: across(span), h: Math.round(Math.max(300, across(span) * 0.53)) };
    for (let c = 0; c < span; c++) bottom[c] = top.h + WALL_GAP;
    spans.push([0, span]);
  }
  const tiles = shapes.map((shape): Box => {
    const low = Math.min(...bottom);
    let c = bottom.indexOf(low);
    let span = 1;
    if (shape === "wide") {
      const pair = bottom.findIndex(
        (y, i) => i + 1 < count && y === bottom[i + 1] && y - low < w * 0.8,
      );
      if (pair >= 0) {
        c = pair;
        span = 2;
      }
    }
    const box = {
      x: left(c),
      y: bottom[c],
      w: across(span),
      h: Math.round(across(span) * (shape === "wide" && span === 1 ? 0.75 : RATIO[shape])),
    };
    for (let i = c; i < c + span; i++) bottom[i] = box.y + box.h + WALL_GAP;
    spans.push([c, span]);
    return box;
  });
  if (closed) {
    const boxes = top ? [top, ...tiles] : tiles;
    const end = Math.max(...bottom);
    for (let i = boxes.length - 1; i >= 0; i--) {
      const box = boxes[i];
      const span = spans[i];
      for (let c = span[0] + span[1]; c < count && bottom[c] <= box.y; c++) {
        span[1]++;
        bottom[c] = box.y + box.h + WALL_GAP;
      }
      box.w = across(span[1]);
    }
    boxes.forEach((box, i) => {
      const [from, n] = spans[i];
      const under = boxes
        .filter((one, k) => one.y > box.y && spans[k][0] < from + n && from < spans[k][0] + spans[k][1])
        .map((one) => one.y);
      box.h = Math.min(end, ...under) - WALL_GAP - box.y;
    });
    bottom.fill(end);
  }
  return { hero: top, tiles, height: Math.max(0, Math.max(...bottom) - WALL_GAP) };
}

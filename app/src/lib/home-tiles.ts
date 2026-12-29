import type { HomeRow } from "@/views/home/home-types";
import type { Slide } from "@/components/hero-carousel";
import type { HomeRowCustomization } from "./home-customization";
import { HOME_ROWS_OFF_AT_FIRST } from "./home-customization";
import {
  BECAUSE_ROW,
  FINISHED_ROW,
  HIDDEN_GEMS_ROW,
  MOOD_MORE_ROW,
  MOOD_ROW,
  SEASON_ANIME_ROW,
} from "./home-defaults";

// A Home somebody put together from tiles. It is kept beside the order and the hidden rows, which
// stay as they were, so the normal Home is always one press away.

export type HomeTileKind = "banner" | "continue" | "row" | "streaming" | "collections" | "page";
export type HomeTileSize = "full" | "half" | "third";
export type HomeTileLook = "auto" | "slim" | "posters" | "wide" | "top10";

export type HomeTile = {
  id: string;
  kind: HomeTileKind;
  size: HomeTileSize;
  /** A row's key, a page's id, or what a banner shows: MIX_BANNER, PICKS_BANNER or a row's key. */
  source?: string;
  look?: HomeTileLook;
  name?: string;
};

/** What somebody picks for a tile. Its place and its size belong to the tile itself. */
export type TileChoice = Pick<HomeTile, "kind" | "source">;

export const MAX_TILES = 150;
/** What is being watched, then the featured picks, as on the normal Home. */
export const MIX_BANNER = "mix";
export const PICKS_BANNER = "picks";

const KINDS: readonly string[] = ["banner", "continue", "row", "streaming", "collections", "page"];
const SIZES: readonly string[] = ["full", "half", "third"];
const NEEDS_SOURCE = new Set<HomeTileKind>(["banner", "row", "page"]);
const LOOKS: Partial<Record<HomeTileKind, readonly HomeTileLook[]>> = {
  banner: ["auto", "slim"],
  row: ["auto", "posters", "wide", "top10"],
};
const MAX_SOURCE = 300;
const MAX_NAME = 80;

export function tileLooks(kind: HomeTileKind): readonly HomeTileLook[] {
  return LOOKS[kind] ?? [];
}

/** Rows and pages carry a name of their own. A banner shows the titles' names instead. */
export function canRenameTile(kind: HomeTileKind): boolean {
  return kind === "row" || kind === "page";
}

/**
 * The saved tiles that make sense. They also arrive from other devices, and an address could hold
 * a key, so a tile that names one is left out.
 */
export function readTiles(saved: unknown): HomeTile[] {
  return [...readable(saved).values()];
}

/** The same tiles, each by its place in what is saved. */
function readable(saved: unknown): Map<number, HomeTile> {
  const out = new Map<number, HomeTile>();
  if (!Array.isArray(saved)) return out;
  const ids = new Set<string>();
  for (const [at, raw] of saved.entries()) {
    if (out.size >= MAX_TILES) break;
    if (!raw || typeof raw !== "object") continue;
    const { id, kind, size, source, look, name } = raw as Record<string, unknown>;
    if (typeof id !== "string" || !id || ids.has(id)) continue;
    if (typeof kind !== "string" || !KINDS.includes(kind)) continue;
    const tile: HomeTile = {
      id,
      kind: kind as HomeTileKind,
      size: SIZES.includes(size as string) ? (size as HomeTileSize) : "full",
    };
    if (NEEDS_SOURCE.has(tile.kind)) {
      if (typeof source !== "string" || !source || source.length > MAX_SOURCE) continue;
      if (source.includes("://")) continue;
      tile.source = source;
    }
    if (look !== "auto" && tileLooks(tile.kind).includes(look as HomeTileLook))
      tile.look = look as HomeTileLook;
    const words = typeof name === "string" ? name.trim().slice(0, MAX_NAME) : "";
    if (words && canRenameTile(tile.kind) && !words.includes("://")) tile.name = words;
    ids.add(id);
    out.set(at, tile);
  }
  return out;
}

const FIELDS = ["size", "look", "name"] as const;

/** The longest run of ids both lists have in the same order: the tiles nobody moved. */
function unmoved(before: readonly string[], after: readonly string[]): Set<string> {
  const places = before.map((id) => after.indexOf(id));
  const runs: number[][] = [];
  let best: number[] = [];
  places.forEach((place, i) => {
    let longest: number[] = [];
    for (let j = 0; j < i; j++)
      if (places[j] >= 0 && places[j] < place && runs[j].length > longest.length) longest = runs[j];
    runs[i] = [...longest, place];
    if (place >= 0 && runs[i].length > best.length) best = runs[i];
  });
  return new Set(best.map((place) => after[place]));
}

/**
 * `next` as it is saved: with the tiles and the fields of a newer app, which `readTiles` leaves out.
 * Those tiles stay where they stood or behind the one they followed, and a tile somebody changed
 * keeps what else it has.
 */
export function saveTiles(saved: unknown, next: readonly HomeTile[]): HomeTile[] {
  if (!Array.isArray(saved)) return [...next];
  const known = readable(saved);
  const held = new Map([...known].map(([at, tile]) => [tile.id, { tile, raw: saved[at] }]));
  const others = new Set(saved.filter((_, at) => !known.has(at)).map((raw) => raw?.id));
  const out: HomeTile[] = next.map((tile) => {
    const was = held.get(tile.id);
    // Tiles made from the normal Home count from one, and a tile not shown here can have that id.
    if (!was) return others.has(tile.id) ? { ...tile, id: newTileId([...next, ...saved]) } : tile;
    if (was.tile.kind !== tile.kind || was.tile.source !== tile.source) return tile;
    const kept = { ...was.raw };
    for (const field of FIELDS) {
      if (tile[field] === was.tile[field]) continue;
      if (tile[field] === undefined) delete kept[field];
      else kept[field] = tile[field];
    }
    return kept;
  });
  const ids = next.map((tile) => tile.id);
  const before = [...held.keys()];
  const apart = ids.filter((id, i) => id !== before[i]);
  // Two tiles traded places, so it can't be told which one moved: the others stand where they stood.
  if (ids.length === before.length && apart.length === 2 && apart.every((id) => held.has(id))) {
    const turn = out.values();
    return saved
      .map((raw, at) => (known.has(at) ? turn.next().value : raw))
      .filter((raw) => raw && typeof raw === "object");
  }
  const still = unmoved(before, ids);
  const placed = new Map(ids.map((id, i) => [id, out[i]]));
  let last: HomeTile | undefined;
  /** What stood above every tile that is still there. */
  let first: HomeTile[] = [];
  for (const [at, raw] of saved.entries()) {
    const tile = known.get(at);
    if (tile && still.has(tile.id)) {
      last = placed.get(tile.id)!;
      out.splice(out.indexOf(last), 0, ...first);
      first = [];
    } else if (!tile && raw && typeof raw === "object") {
      if (!last) first.push(raw);
      else {
        out.splice(out.indexOf(last) + 1, 0, raw);
        last = raw;
      }
    }
  }
  return [...out, ...first];
}

export function newTileId(tiles: readonly (HomeTile | null)[]): string {
  const used = new Set(tiles.map((tile) => tile?.id));
  for (;;) {
    const id = `t${Math.random().toString(36).slice(2, 9)}`;
    if (!used.has(id)) return id;
  }
}

/** The banner that opens the page: first, as wide as the page, and tall. */
export function leadBanner(tiles: readonly HomeTile[]): HomeTile | null {
  const first = tiles[0];
  return first?.kind === "banner" && first.size === "full" && first.look !== "slim" ? first : null;
}

/** A new tile goes to the top, right under the banner that opens the page. */
export function addTile(
  tiles: readonly HomeTile[],
  choice: TileChoice,
): { tiles: HomeTile[]; id: string | null } {
  if (tiles.length >= MAX_TILES) return { tiles: [...tiles], id: null };
  const tile: HomeTile = {
    id: newTileId(tiles),
    size: choice.kind === "page" ? "third" : "full",
    ...choice,
  };
  const at = leadBanner(tiles) ? 1 : 0;
  return { tiles: [...tiles.slice(0, at), tile, ...tiles.slice(at)], id: tile.id };
}

/** Puts something else in a tile's place. A name or a look only stays while it still fits. */
export function swapTile(tiles: readonly HomeTile[], id: string, choice: TileChoice): HomeTile[] {
  return tiles.map((tile) => {
    if (tile.id !== id) return tile;
    if (tile.kind === choice.kind && tile.source === choice.source) return tile;
    const next: HomeTile = { id, size: tile.size, kind: choice.kind };
    if (choice.source) next.source = choice.source;
    if (tile.look && tile.kind === choice.kind) next.look = tile.look;
    return next;
  });
}

export function moveTile(tiles: readonly HomeTile[], id: string, to: number): HomeTile[] {
  const from = tiles.findIndex((tile) => tile.id === id);
  const at = Math.max(0, Math.min(tiles.length - 1, to));
  if (from < 0 || from === at) return [...tiles];
  const next = [...tiles];
  const [tile] = next.splice(from, 1);
  next.splice(at, 0, tile);
  return next;
}

export function patchTile(
  tiles: readonly HomeTile[],
  id: string,
  patch: Partial<Pick<HomeTile, "size" | "look" | "name">>,
): HomeTile[] {
  return readTiles(tiles.map((tile) => (tile.id === id ? { ...tile, ...patch } : tile)));
}

type SeedRow = Pick<HomeRow, "key" | "rank"> & { ranked: boolean };

/** The normal Home, in the order it shows its parts. */
export type HomeParts = {
  banner: string | null;
  continueWatching: boolean;
  continueFirst: boolean;
  top: SeedRow[];
  streaming: boolean;
  middle: SeedRow[];
  /** The key of the row shown as a Top 10 above the others. */
  top10: string | null;
  collections: boolean;
  rest: SeedRow[];
};

/** The normal Home as tiles, so somebody starts from what they already have. */
export function tilesFromHome(parts: HomeParts): HomeTile[] {
  const out: HomeTile[] = [];
  const put = (kind: HomeTileKind, source?: string, look?: HomeTileLook) => {
    const tile: HomeTile = { id: `t${out.length + 1}`, kind, size: "full" };
    if (source) tile.source = source;
    if (look) tile.look = look;
    out.push(tile);
  };
  const row = ({ key, rank, ranked }: SeedRow) =>
    put("row", key, ranked === !!rank ? undefined : ranked ? "top10" : "posters");
  if (parts.continueWatching && parts.continueFirst) put("continue");
  if (parts.banner) put("banner", parts.banner);
  if (parts.continueWatching && !parts.continueFirst) put("continue");
  parts.top.forEach(row);
  if (parts.streaming) put("streaming");
  parts.middle.forEach(row);
  if (parts.top10) put("row", parts.top10, "top10");
  if (parts.collections) put("collections");
  parts.rest.forEach(row);
  return readTiles(out);
}

/** Parts of Home that load or show something only while they are switched on. */
const SWITCHED = [
  "home-manga",
  "home-sports",
  "new-episodes",
  "coming-up",
  "tmdb-top10-mix",
  BECAUSE_ROW,
  FINISHED_ROW,
  MOOD_ROW,
  MOOD_MORE_ROW,
  SEASON_ANIME_ROW,
  HIDDEN_GEMS_ROW,
];

/** The saved Home as its tiles need it: what no tile asks for is switched off, and the rest on. */
export function tileCustomization(
  saved: HomeRowCustomization,
  tiles: readonly HomeTile[],
): HomeRowCustomization {
  const rows = new Set(tiles.map((tile) => tile.source).filter((key): key is string => !!key));
  const hidden = SWITCHED.filter((key) => !rows.has(key));
  if (!tiles.some((tile) => tile.kind === "continue")) hidden.push("cw");
  if (!leadBanner(tiles)) hidden.push("hero");
  return {
    ...saved,
    order: [],
    hidden,
    numerals: [],
    heroSource: null,
    cwTop: false,
    shown: [...HOME_ROWS_OFF_AT_FIRST].filter((key) => rows.has(key)),
  };
}

/** A row's titles for a banner, the ones with a wide picture first. */
export function bannerSlidesOf(metas: HomeRow["metas"], most = 4): Slide[] {
  const usable = metas.filter((meta) => typeof meta.id === "string");
  return [
    ...usable.filter((meta) => meta.background && meta.background !== meta.poster),
    ...usable.filter(
      (meta) => meta.poster && (!meta.background || meta.background === meta.poster),
    ),
  ]
    .slice(0, most)
    .map((meta) => ({ meta }));
}

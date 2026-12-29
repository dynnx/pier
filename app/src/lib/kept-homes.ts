import { resetHomeRows, type HomeRowCustomization } from "./home-customization";

/** A Home that made room for another one, whole, so it can be put back as it was. */
export type KeptHome = { id: string; at: number; rows: HomeRowCustomization };

type Homes = { homeRows: HomeRowCustomization; keptHomes: KeptHome[] };

const isBag = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** With everything a Home of an older version doesn't have yet. */
const whole = (rows: unknown): HomeRowCustomization => ({
  ...resetHomeRows(),
  ...(isBag(rows) ? rows : {}),
});

/** The same text for two Homes that show the same. */
function textOf(rows: unknown): string {
  const { tiles, tilesOn, ...rest } = whole(rows);
  return JSON.stringify(
    { ...rest, tiles: Array.isArray(tiles) ? tiles : [], tilesOn: tilesOn === true },
    (_name, value: unknown) =>
      isBag(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
        : value,
  );
}

const UNTOUCHED = textOf(null);
const isUntouched = (rows: unknown) => textOf(rows) === UNTOUCHED;

/** The kept Homes that make sense, each of them once, and never one that is on show. */
export function readKeptHomes(saved: unknown, onShow?: unknown): KeptHome[] {
  if (!Array.isArray(saved)) return [];
  const seen = new Set([UNTOUCHED, textOf(onShow)]);
  const ids = new Set<string>();
  const out: KeptHome[] = [];
  for (const one of saved as unknown[]) {
    if (!isBag(one) || typeof one.id !== "string" || !one.id) continue;
    if (!isBag(one.rows) || seen.has(textOf(one.rows))) continue;
    let id = one.id;
    while (ids.has(id)) id += "x";
    ids.add(id);
    seen.add(textOf(one.rows));
    const at = typeof one.at === "number" && Number.isFinite(one.at) ? one.at : 0;
    out.push({ id, at, rows: whole(one.rows) });
  }
  return out;
}

const aside = (rows: unknown, now: number): KeptHome => ({
  id: `h${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`,
  at: now,
  rows: whole(rows),
});

/** The list with the Home that was on show on top, while `onShow` takes its place. */
export const keepAside = (rows: unknown, kept: unknown, onShow: unknown, now: number): KeptHome[] =>
  readKeptHomes([aside(rows, now), ...(Array.isArray(kept) ? (kept as unknown[]) : [])], onShow);

/** What a screen calls it, to be translated there. */
export const keptHomeName = ({ rows }: KeptHome) => (rows.tilesOn ? "Your Home" : "Normal Home");

/** Puts a kept Home on show. The one that was there is kept in its place. */
export function showKeptHome({ homeRows, keptHomes }: Homes, id: string, now: number): Homes {
  const next = keptHomes.find((home) => home.id === id);
  if (!next) return { homeRows, keptHomes };
  const others = keptHomes.filter((home) => home !== next);
  return {
    homeRows: next.rows,
    keptHomes: readKeptHomes([aside(homeRows, now), ...others], next.rows),
  };
}

/** A restore shows the Home of the file and keeps the one from here. A file without a Home of its own changes nothing. */
export function restoredHomes(
  file: Record<string, unknown>,
  own: Record<string, unknown>,
  now: number,
): Partial<Homes> {
  const lists = [own.keptHomes, file.keptHomes].flatMap((list) =>
    Array.isArray(list) ? (list as unknown[]) : [],
  );
  const stays = !isUntouched(own.homeRows) && isUntouched(file.homeRows);
  const homeRows = stays ? own.homeRows : file.homeRows;
  const keptHomes = readKeptHomes([aside(own.homeRows, now), ...lists], homeRows);
  return {
    ...(isBag(homeRows) ? { homeRows: homeRows as HomeRowCustomization } : {}),
    ...(keptHomes.length > 0 ? { keptHomes } : {}),
  };
}

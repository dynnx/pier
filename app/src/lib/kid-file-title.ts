import { parse } from "parse-torrent-title";
import type { Meta } from "./cinemeta";
import { releaseYear } from "./release-info";
import { searchCinemeta } from "./search";
import { matchTitle } from "./streams/same-title";
import { isMagnetId } from "./torrent/magnet";

const GROWN_UP_NAME = /\b(xxx|porn\w*|hentai|uncensored)\b/i;
const known = new Map<string, Meta>();

type Reading = { title: string; years: number[] };

/**
 * What the name can say. A number at its end is the release year or a part of the title, as in
 * "Blade Runner 2049": both are asked for, and it is the year only where that fits.
 */
function readingsOf(name: string, told: number, show: boolean): Reading[] {
  const said = parse(name);
  const read = (said.title ?? "").trim();
  const own = /^(.*?)\s*\b((?:19|20)\d\d)$/.exec(read);
  const year = said.year ?? Number.NaN;
  const given = (...years: number[]) => years.filter(Number.isFinite);
  const readings: Reading[] = [];
  if (own) {
    readings.push({ title: read, years: given(year, told) });
    readings.push({ title: own[1], years: given(Number(own[2]), year, told) });
  } else {
    readings.push({ title: read, years: given(year, told) });
    // "Wonder.Woman.1984.2020.mkv": the year is the second one.
    const after = new RegExp(`(?<!\\d)${year}[\\s._([-]+((?:19|20)\\d\\d)(?!\\d)`).exec(name);
    if (said.year)
      readings.push({ title: `${read} ${year}`, years: given(Number(after?.[1] ?? NaN), told) });
  }
  return readings.filter(
    ({ title, years }) =>
      title.length > 1 && (show || years.length > 0 || /(^|\s)(19|20)\d\d$/.test(title)),
  );
}

/**
 * The film or show a link or file is, by its name. Its rating then decides for a child, so only the
 * whole title counts, for a film with its year, and only when a single one has it. Lists disagree
 * by a year about when a film came out, so that one counts too when no other has the exact one.
 * A torrent's name is not looked up, so it stays unknown.
 */
export async function titleOfFile(file: Pick<Meta, "id" | "name" | "type" | "releaseInfo">) {
  const before = known.get(file.id);
  if (before) return before;
  if (isMagnetId(file.id)) return null;
  if (GROWN_UP_NAME.test(file.name)) return null;
  const name = file.name.replace(/ · /g, " ");
  const said = parse(name);
  const show = file.type === "series" || (said.season != null && said.episode != null);
  /** The whole name with nothing said about the year. */
  const named = new Map<string, Meta>();
  const exact = new Map<string, Meta>();
  const near = new Map<string, Meta>();
  await Promise.all(
    readingsOf(name, releaseYear(file.releaseInfo) ?? Number.NaN, show).map(
      async ({ title, years }) => {
        const { movies, series } = await searchCinemeta(title);
        for (const one of show ? series : movies) {
          const from = releaseYear(one.releaseInfo) ?? Number.NaN;
          if (matchTitle([one.name], title, true) !== "sure") continue;
          if (years.length === 0) named.set(one.id, one);
          else if (years.every((year) => from === year)) exact.set(one.id, one);
          else if (years.every((year) => Math.abs(from - year) <= 1)) near.set(one.id, one);
        }
      },
    ),
  );
  const same = new Map([...named, ...(exact.size > 0 ? exact : near)]);
  if (same.size !== 1) return null;
  const [found] = same.values();
  known.set(file.id, found);
  return found;
}

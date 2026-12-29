import { FolderOpen, Play, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import type { ContextMenuTarget } from "@/lib/context-menu";
import type { Meta } from "@/lib/cinemeta";
import { tmdbFromImdbCached, tmdbImdbCached } from "@/lib/providers/tmdb/tmdb-imdb-resolve";
import type { TvdbCollectionHit } from "@/lib/providers/tvdb-collections";
import type { LiveTvHit, MusicSearchHit, SearchPerson, SearchResults } from "@/lib/search";
import { foldName, yearOf, interleave, type TileShape, type WallTitle } from "@/lib/search-wall";
import {
  animeHitMeta,
  EBOOK_SOURCE,
  GROUP_TYPES,
  type StudioSearchGroup,
  type StudioSearchType,
} from "../studio-search";

export type ResultTile = {
  key: string;
  twin: string;
  /** Under "Continue watching". */
  going?: boolean;
  year?: string;
  /** Every other id it is known by. */
  ids?: string[];
  shape: TileShape;
  name: string;
  line?: string;
  live?: boolean;
  /** Keep the whole picture in sight, for a channel's logo. */
  logo?: boolean;
  image?: string;
  wide?: string;
  /** A film or show: its poster follows the poster settings, and it can be played and kept. */
  meta?: Meta;
  next?: WallTitle["next"];
  overview?: string;
  facts?: string[];
  menu?: ContextMenuTarget;
  open: () => void;
};

export type ResultActions = {
  openMeta: (meta: Meta) => void;
  openManga: (id: string) => void;
  openEBook: (id: string) => void;
  openMusic: (hit: MusicSearchHit) => void;
  openPerson: (person: SearchPerson) => void;
  openCollection: (hit: TvdbCollectionHit) => void;
  openSports: () => void;
  playChannel: (hit: LiveTvHit) => void;
};
type Words = (key: string, values?: Record<string, string | number>) => string;

const picture = (path: string) => `https://image.tmdb.org/t/p/h632${path}`;
const dots = (...parts: (string | number | null | undefined | false)[]) =>
  parts.filter(Boolean).join(" · ");

const actionMenu = (
  id: string,
  label: string,
  image: string | undefined,
  icon: ReactNode,
  action: string,
  run: () => void,
): ContextMenuTarget => ({
  kind: "actions",
  id,
  label,
  image: image ? { src: image, label } : undefined,
  actions: () => [{ id: `${id}:open`, icon, label: action, run }],
});

function dayLabel(ms: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(ms));
  } catch {
    return "";
  }
}

/** What Pier has learned already about one title in two places. Asks nobody. */
const otherIds = (id: string, more: string[] = []) =>
  [...new Set([id, ...more].flatMap((one) => [one, tmdbImdbCached(one), tmdbFromImdbCached(one)]))].filter(
    (one): one is string => !!one && one !== id,
  );

export function metaTile(
  meta: Meta,
  kind: string,
  go: ResultActions,
  line = dots(kind, meta.releaseInfo),
): ResultTile {
  return {
    key: meta.id,
    twin: `title|${meta.type === "movie"}|${foldName(meta.name)}`,
    year: yearOf(meta),
    ids: otherIds(meta.id),
    shape: "poster",
    name: meta.name,
    line,
    image: meta.poster,
    wide: meta.background !== meta.poster ? (meta.background ?? undefined) : undefined,
    meta,
    overview: meta.description,
    facts: [
      kind,
      meta.releaseInfo ?? "",
      (meta.genres ?? []).slice(0, 2).join(", "),
      meta.imdbRating && meta.imdbRating !== "0" ? meta.imdbRating : "",
    ].filter(Boolean),
    menu: { kind: "meta", meta },
    open: () => go.openMeta(meta),
  };
}

const FROM: Record<NonNullable<WallTitle["from"]>, string> = {
  continue: "Continue watching",
  list: "In library",
  computer: "On this computer",
  reading: "Continue reading",
  book: "On this computer",
};

/** Titles of this person's own, found without asking anyone. */
export function ownTile(one: WallTitle, t: Words, go: ResultActions): ResultTile {
  const line = one.from && t(FROM[one.from]);
  if (one.meta) {
    const kind = one.meta.type === "movie" ? t("Movie") : t("Series");
    return {
      ...metaTile(one.meta, kind, go, line),
      ids: otherIds(one.id, one.ids),
      image: one.poster,
      wide: one.wide,
      next: one.from === "continue" ? one.next : undefined,
      going: one.from === "continue" || undefined,
      facts: [kind, line ?? ""].filter(Boolean),
    };
  }
  const open = () => (one.kind === "manga" ? go.openManga(one.id) : go.openEBook(one.id));
  return {
    key: one.id,
    twin: `${one.kind}|${foldName(one.name)}`,
    shape: "poster",
    name: one.name,
    line,
    image: one.poster,
    facts: [one.kind === "manga" ? t("Manga") : t("eBook"), line ?? ""].filter(Boolean),
    menu:
      one.kind === "manga"
        ? { kind: "manga", id: one.id, title: one.name, cover: one.poster }
        : { kind: "ebook", id: one.id },
    open,
  };
}

export function personTile(one: SearchPerson, t: Words, go: ResultActions): ResultTile {
  const image = one.profile ? picture(one.profile) : undefined;
  const open = () => go.openPerson(one);
  return {
    key: `person:${one.id}`,
    twin: `person|${one.id}`,
    shape: "square",
    name: one.name,
    line: one.knownFor || t("People"),
    image,
    facts: [one.knownFor ?? ""].filter(Boolean),
    menu: actionMenu(
      `person:${one.id}`,
      one.name,
      image,
      <UserRound size={16} />,
      t("View details"),
      open,
    ),
    open,
  };
}

/** Every result as a tile, by kind, in the order the wall takes them. */
export function resultTiles({
  results,
  collections,
  group,
  type,
  addon,
  online,
  t,
  go,
}: {
  results: SearchResults;
  collections: TvdbCollectionHit[];
  group: StudioSearchGroup;
  type: StudioSearchType | null;
  /** Only what this add-on found. */
  addon: string | null;
  online: boolean;
  t: Words;
  go: ResultActions;
}): ResultTile[] {
  const nameOf = (meta: Meta) => `${meta.type === "movie"}|${foldName(meta.name)}`;
  const fromAddons = (id: string | null) => {
    const had = new Map<string, string[]>();
    if (!id)
      for (const meta of [...results.movies, ...results.series])
        had.set(nameOf(meta), [
          ...(had.get(nameOf(meta)) ?? []),
          meta.releaseInfo?.slice(0, 4) ?? "",
        ]);
    return results.addonGroups
      .filter((one) => !id || one.id === id)
      .map((one) =>
        one.metas
          .filter((meta) => {
            // The same film from two places is one tile. A remake with another year is not.
            const years = had.get(nameOf(meta));
            const year = meta.releaseInfo?.slice(0, 4) ?? "";
            return !years || (year !== "" && !years.includes(year) && !years.includes(""));
          })
          .map((meta) => {
            const kind = meta.type === "movie" ? t("Movie") : t("Series");
            return metaTile(meta, kind, go, dots(kind, meta.releaseInfo, one.name));
          }),
      );
  };
  if (addon) return once(fromAddons(addon).flat());

  const show = (ty: StudioSearchType) =>
    (group === "all" || GROUP_TYPES[group].includes(ty)) && (!type || type === ty);
  const when = <T,>(ty: StudioSearchType, list: T[], make: (one: T) => ResultTile) =>
    show(ty) ? list.map(make) : [];

  const movies = when("movies", results.movies, (one) => metaTile(one, t("Movie"), go));
  const shows = when("shows", results.series, (one) => metaTile(one, t("Series"), go));
  const anime = when("anime", results.anime, (one) => metaTile(animeHitMeta(one), t("Anime"), go));
  const people = when(
    "people",
    // One without a photo only when there is nobody with one.
    results.people.some((one) => one.profile)
      ? results.people.filter((one) => one.profile)
      : results.people.slice(0, 6),
    (one) => personTile(one, t, go),
  );
  const live = when("live", results.liveTv, (hit): ResultTile => {
    const open = () => go.playChannel(hit);
    const id = `channel:${hit.playlistId}:${hit.channelId}`;
    return {
      key: `${id}:${hit.url}`,
      twin: id,
      shape: "wide",
      name: hit.name,
      line: dots(hit.group, hit.playlistName),
      live: true,
      logo: true,
      image: hit.logo ?? undefined,
      facts: [t("Live TV"), dots(hit.group, hit.playlistName)],
      menu: actionMenu(id, hit.name, hit.logo ?? undefined, <Play size={16} />, t("Play"), open),
      open,
    };
  });
  // Never a score here, whatever the setting: only who, which league and the day.
  const sports = when("sports", results.sports, (one): ResultTile => ({
    key: `sports:${one.id}`,
    twin: `sports|${one.id}`,
    shape: "wide",
    name: one.name,
    line: dots(t("Sports"), one.league, dayLabel(one.startMs)),
    image: one.thumb || one.poster || one.badge,
    facts: [t("Sports"), one.league, dayLabel(one.startMs)].filter(Boolean),
    open: go.openSports,
  }));
  const manga = (ty: "manga" | "comics") =>
    when(ty, results[ty], (one): ResultTile => {
      const open = () => go.openManga(one.id);
      const kind = ty === "manga" ? t("Manga") : t("Comics");
      const place = "sourceName" in one ? t(String(one.sourceName)) : undefined;
      return {
        key: one.id,
        twin: `manga|${foldName(one.title)}`,
        shape: "poster",
        name: one.title,
        line: dots(kind, one.author ?? one.year, place),
        image: one.cover,
        overview: one.description,
        facts: [kind, String(one.year ?? ""), one.author ?? "", place ?? ""].filter(Boolean),
        menu: { kind: "manga", id: one.id, title: one.title, cover: one.cover },
        open,
      };
    });
  const books = when("ebooks", results.ebooks, (one): ResultTile => {
    const open = () => go.openEBook(one.id);
    const place = EBOOK_SOURCE[one.source] ?? one.providerName;
    return {
      key: one.id,
      twin: `book|${foldName(one.title)}`,
      shape: "poster",
      name: one.title,
      line: dots(t("eBook"), one.authors[0], place),
      image: one.cover,
      facts: [t("eBook"), one.authors[0] ?? "", place ?? ""].filter(Boolean),
      menu: { kind: "ebook", id: one.id },
      open,
    };
  });
  const music = (["artist", "album", "track"] as const).flatMap((kind) =>
    when(
      kind,
      results.music.filter((one) => one.kind === kind),
      (one): ResultTile => ({
        key: `music:${one.id}`,
        twin: `music|${one.id}`,
        shape: "square",
        name: one.title,
        line: one.subtitle ? dots(t("Music"), one.subtitle) : t("Music"),
        image: one.artwork,
        facts: [t("Music"), one.subtitle].filter(Boolean),
        open: () => go.openMusic(one),
      }),
    ),
  );
  const sets =
    (group === "all" || group === "watch") && !type
      ? collections.map((one): ResultTile => {
          const open = () => go.openCollection(one);
          return {
            key: `collection:${one.id}`,
            twin: `collection|${one.id}`,
            shape: "wide",
            name: one.name,
            line: t("Collection"),
            image: one.image ?? undefined,
            facts: [t("Collection")],
            menu: actionMenu(
              `tvdb-collection:${one.id}`,
              one.name,
              one.image ?? undefined,
              <FolderOpen size={16} />,
              t("Open collection"),
              open,
            ),
            open,
          };
        })
      : [];
  const addons = online && (group === "all" || group === "watch") && !type ? fromAddons(null) : [];
  const films = [movies, shows].map((list) => list.map(sometimesWide));
  return once(
    interleave([
      films[0],
      films[1],
      live,
      anime.map(sometimesWide),
      people,
      manga("manga"),
      sets,
      sports,
      music,
      books,
      manga("comics"),
      ...addons,
    ]),
  );
}

/** Now and then a film with a wide picture gets a wide tile. */
const sometimesWide = (one: ResultTile, at: number): ResultTile =>
  one.wide && at % 4 === 2 ? { ...one, shape: "wide" } : one;

function once(tiles: ResultTile[]): ResultTile[] {
  const seen = new Set<string>();
  return tiles.filter((one) => !seen.has(one.key) && seen.add(one.key));
}

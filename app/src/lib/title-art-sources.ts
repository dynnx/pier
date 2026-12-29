import { anilistRequest } from "@/lib/anilist/client";
import { mangaTitleKey } from "@/lib/manga/title";
import { externalToKitsu, kitsuToAnilist, kitsuToImdb } from "@/lib/providers/anime-mapping";
import { fanartEverything, type FanartFile } from "@/lib/providers/fanart";
import { get } from "@/lib/providers/tmdb/tmdb-client";
import { tmdbBackdropUrl, tmdbLogoUrl, tmdbPosterUrl } from "@/lib/providers/tmdb/tmdb-image-rungs";
import { tmdbIdFromImdb, tmdbImdbId } from "@/lib/providers/tmdb/tmdb-imdb-resolve";
import { tvdbSeriesArtworks, tvdbSeriesByImdb, type TvdbArtwork } from "@/lib/providers/tvdb";
import { safeFetch } from "@/lib/safe-fetch";
import { normalizeLang } from "@/lib/subtitles/language";
import type { ArtField } from "@/lib/title-art";

/**
 * Every picture the services Pier already asks have for one title: TMDB, fanart.tv and TheTVDB
 * with the person's own keys where they need one, and Metahub, AniList, MangaDex and Open Library
 * without. Only the title's number or name is sent, and only when somebody opens the picker.
 */
export type ArtPick = {
  field: ArtField;
  url: string;
  source: string;
  /** Two letters, null for a picture without words, undefined where the source does not say. */
  lang?: string | null;
  volume?: string;
};

export type ArtTarget = {
  /** What the choice is kept under. */
  id: string;
  /** Every name the same title goes by here; the choice is kept under each. */
  ids: readonly string[];
  kind: "movie" | "series" | "anime" | "manga" | "book";
  title: string;
  original?: Partial<Record<ArtField, string>>;
  imdbId?: string | null;
  tmdbId?: string | null;
  season?: number;
  seasons?: readonly { number: number; name: string; poster?: string }[];
  /** The work at Open Library. */
  work?: string;
  /** Files of the person's own: their name is told to nobody. */
  quiet?: boolean;
  /** A child is choosing: only covers of what is marked as fine for everybody. */
  child?: boolean;
};

export type ArtPart = { source: string; picks: ArtPick[] };
export type ArtKeys = { tmdb: string; fanart: string; tvdb: string };

type TmdbFile = { file_path?: string; iso_639_1?: string | null };
type TmdbFiles = { posters?: TmdbFile[]; backdrops?: TmdbFile[]; logos?: TmdbFile[] };
type Wide = {
  Media?: {
    bannerImage?: string | null;
    coverImage?: { extraLarge?: string | null } | null;
  } | null;
};

const defaults = {
  tmdb: (key: string, path: string, params: Record<string, string>) =>
    get<TmdbFiles>(key, path, params),
  fanart: fanartEverything,
  tvdb: tvdbSeriesArtworks,
  tvdbId: tvdbSeriesByImdb,
  tmdbId: tmdbIdFromImdb,
  imdbId: tmdbImdbId,
  anilist: (id: number) =>
    anilistRequest<Wide>(
      "query ($id: Int) { Media(id: $id) { bannerImage coverImage { extraLarge } } }",
      { id },
      undefined,
      true,
    ),
  async animeIds(id: string): Promise<{ anilist?: number; imdb?: string }> {
    const [, from, number] = /^(kitsu|mal|anilist|anidb):(\d+)/.exec(id) ?? [];
    if (!from) return {};
    const kitsu =
      from === "kitsu"
        ? Number(number)
        : await externalToKitsu(from === "mal" ? "myanimelist" : from, Number(number));
    const [anilist, imdb] = await Promise.all([
      from === "anilist" ? Number(number) : kitsu ? kitsuToAnilist(kitsu) : null,
      kitsu ? kitsuToImdb(kitsu) : null,
    ]);
    return { anilist: anilist ?? undefined, imdb: imdb ?? undefined };
  },
  async json(url: string): Promise<unknown> {
    const answer = await safeFetch(url, {
      headers: { "User-Agent": "Pier", Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!answer.ok) throw new Error(`${answer.status}`);
    return answer.json();
  },
};
export type ArtDeps = typeof defaults;

// TMDB only gives the languages it is asked for. These are the ones it has pictures in.
const TMDB_LANGUAGES =
  "null,en,de,fr,es,it,pt,ja,ko,zh,ru,pl,tr,ar,hi,id,vi,nl,sv,da,no,fi,cs,sk,hu,ro,bg,el,he,th,uk,hr,sr,sl,lt,lv,et,fa,ta,te,ml,bn,ms,tl,ka,ca,xx";

const word = (code: unknown): string | null | undefined => {
  if (code === undefined) return undefined;
  if (code === null || code === "" || code === "00" || code === "xx") return null;
  return typeof code === "string" ? normalizeLang(code).split("-")[0] : undefined;
};

class Down extends Error {}
const answered = <T>(value: T | null): T => {
  if (value === null) throw new Down();
  return value;
};

async function fromTmdb(target: ArtTarget, tmdbId: string, key: string, deps: ArtDeps) {
  const [, kind, number] = /^tmdb:(movie|tv):(\d+)$/.exec(tmdbId) ?? [];
  if (!kind) return [];
  const season = target.season == null ? "" : `/season/${target.season}`;
  const files = answered(
    await deps.tmdb(key, `${kind}/${number}${season}/images`, {
      include_image_language: TMDB_LANGUAGES,
    }),
  );
  const picks = (
    field: ArtField,
    list: TmdbFile[] | undefined,
    address: (path?: string | null) => string | undefined,
  ): ArtPick[] =>
    (Array.isArray(list) ? list : []).flatMap((file) => {
      const url = file?.file_path?.endsWith(".svg") ? undefined : address(file?.file_path);
      return url ? [{ field, url, source: "TMDB", lang: word(file.iso_639_1 ?? null) }] : [];
    });
  return [
    ...picks("poster", files.posters, tmdbPosterUrl),
    ...picks("backdrop", files.backdrops, tmdbBackdropUrl),
    ...picks("logo", files.logos, tmdbLogoUrl),
  ];
}

function fromFanart(target: ArtTarget, files: Record<string, FanartFile[] | undefined>): ArtPick[] {
  const lists: [ArtField, string[]][] =
    target.season != null
      ? [["poster", ["seasonposter"]]]
      : [
          ["poster", ["movieposter", "tvposter"]],
          ["backdrop", ["moviebackground", "showbackground"]],
          ["logo", ["hdmovielogo", "movielogo", "hdtvlogo", "clearlogo"]],
        ];
  return lists.flatMap(([field, names]) =>
    names
      .flatMap((name) => (Array.isArray(files[name]) ? files[name]! : []))
      .filter((file) => target.season == null || Number(file.season) === target.season)
      .flatMap((file) =>
        file.url
          ? [{ field, url: file.url, source: "fanart.tv", lang: word(file.lang ?? null) }]
          : [],
      ),
  );
}

const TVDB_FIELDS: Record<number, ArtField> = { 2: "poster", 3: "backdrop", 23: "logo" };
const fromTvdb = (files: TvdbArtwork[]): ArtPick[] =>
  files.flatMap((file) => {
    const field = TVDB_FIELDS[Number(file.type)];
    if (!field || !file.image?.startsWith("https://")) return [];
    return [
      {
        field,
        url: file.image,
        source: "TheTVDB",
        lang: file.includesText === false ? null : word(file.language || undefined),
      },
    ];
  });

const fromMetahub = (imdb: string): ArtPick[] =>
  (
    [
      ["poster", `poster/medium/${imdb}`],
      ["backdrop", `background/large/${imdb}`],
      ["logo", `logo/medium/${imdb}`],
    ] as const
  ).map(([field, path]) => ({
    field,
    url: `https://images.metahub.space/${path}/img`,
    source: "Metahub",
    lang: field === "backdrop" ? null : undefined,
  }));

const rows = (value: unknown, field: string): Record<string, any>[] => {
  const list = (value as Record<string, unknown> | null)?.[field];
  return Array.isArray(list) ? list.filter((one) => one && typeof one === "object") : [];
};

const MANGADEX = "https://api.mangadex.org";
const DEX_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

async function fromMangaDex(target: ArtTarget, deps: ArtDeps): Promise<ArtPick[]> {
  let id = target.ids.map((one) => one.split("::").pop()!).find((one) => DEX_ID.test(one));
  if (!id) {
    const query = new URLSearchParams({ title: target.title, limit: "10" });
    for (const rating of target.child ? ["safe"] : ["safe", "suggestive"])
      query.append("contentRating[]", rating);
    const wanted = mangaTitleKey(target.title);
    const hit = rows(await deps.json(`${MANGADEX}/manga?${query}`), "data").find((one) =>
      [one.attributes?.title, ...(one.attributes?.altTitles ?? [])]
        .flatMap((names) => Object.values(names ?? {}))
        .some((name) => typeof name === "string" && mangaTitleKey(name) === wanted),
    );
    if (!wanted || !hit || !DEX_ID.test(String(hit.id))) return [];
    id = String(hit.id);
  } else if (target.child) {
    const found = (await deps.json(`${MANGADEX}/manga/${id}`)) as {
      data?: { attributes?: { contentRating?: string } };
    } | null;
    if (found?.data?.attributes?.contentRating !== "safe") return [];
  }
  const covers = rows(
    await deps.json(`${MANGADEX}/cover?manga[]=${id}&limit=100&order[volume]=asc`),
    "data",
  );
  return covers.flatMap(({ attributes: a }) =>
    /^[\w-]+\.\w+$/.test(a?.fileName ?? "")
      ? [
          {
            field: "poster" as const,
            url: `https://uploads.mangadex.org/covers/${id}/${a.fileName}.512.jpg`,
            source: "MangaDex",
            lang: word(a.locale ?? undefined),
            volume: a.volume ? String(a.volume) : undefined,
          },
        ]
      : [],
  );
}

async function fromAnilist(id: number, deps: ArtDeps): Promise<ArtPick[]> {
  const media = answered(await deps.anilist(id)).Media;
  const picks: ArtPick[] = [];
  if (media?.coverImage?.extraLarge)
    picks.push({ field: "poster", url: media.coverImage.extraLarge, source: "AniList" });
  if (media?.bannerImage)
    picks.push({ field: "backdrop", url: media.bannerImage, source: "AniList", lang: null });
  return picks;
}

async function fromOpenLibrary(work: string, deps: ArtDeps): Promise<ArtPick[]> {
  const list = await deps.json(
    `https://openlibrary.org/works/${encodeURIComponent(work)}/editions.json?limit=200`,
  );
  return rows(list, "entries").flatMap((edition) => {
    const lang = word(rows(edition, "languages")[0]?.key?.split("/").pop());
    return (Array.isArray(edition.covers) ? edition.covers : [])
      .filter((cover) => Number.isSafeInteger(cover) && cover > 0)
      .map((cover) => ({
        field: "poster" as const,
        url: `https://covers.openlibrary.org/b/id/${cover}-L.jpg`,
        source: "Open Library",
        lang,
      }));
  });
}

export type ArtAnswer = {
  /** A source could not be reached, so an empty answer does not mean that there are none. */
  failed: boolean;
  /** The other numbers of the same title that came up on the way. */
  ids: string[];
};

/** Tells `onPart` what each source has as it answers. */
export async function findTitleArt(
  target: ArtTarget,
  keys: ArtKeys,
  onPart: (part: ArtPart) => void,
  overrides: Partial<ArtDeps> = {},
): Promise<ArtAnswer> {
  if (target.quiet) return { failed: false, ids: [] };
  const deps = { ...defaults, ...overrides };
  const seen = new Set<string>();
  let failed = false;
  const ask = async (source: string, work: Promise<ArtPick[]> | ArtPick[]) => {
    try {
      const picks = (await work).filter((pick) => {
        const key = `${pick.field} ${pick.url}`;
        return !seen.has(key) && seen.add(key);
      });
      if (picks.length) onPart({ source, picks });
    } catch {
      failed = true;
    }
  };
  if (target.kind === "book") {
    if (target.work) await ask("Open Library", fromOpenLibrary(target.work, deps));
    return { failed, ids: [] };
  }
  const anilistId = target.ids.map((id) => /^anilist:(\d+)$/.exec(id)?.[1]).find(Boolean);
  if (target.kind === "manga") {
    await Promise.all([
      ask("MangaDex", fromMangaDex(target, deps)),
      anilistId && ask("AniList", fromAnilist(Number(anilistId), deps)),
    ]);
    return { failed, ids: [] };
  }

  const anime = await deps.animeIds(target.id).catch(() => {
    failed = true;
    return {} as { anilist?: number; imdb?: string };
  });
  let imdb = [target.imdbId, ...target.ids, anime.imdb].find((id) => /^tt\d+$/.test(id ?? ""));
  let tmdb = [target.tmdbId, ...target.ids].find((id) => /^tmdb:(movie|tv):\d+$/.test(id ?? ""));
  if (keys.tmdb && !tmdb && imdb) {
    tmdb = await deps
      .tmdbId(keys.tmdb, imdb, target.kind === "movie" ? "movie" : "series")
      .catch(() => null);
    // It knows nearly everything with an IMDb number, so no answer means that it was not reached.
    failed ||= !tmdb;
  }
  if (keys.tmdb && tmdb && !imdb) imdb = await deps.imdbId(keys.tmdb, tmdb).catch(() => null);
  const show = target.kind !== "movie" && !tmdb?.startsWith("tmdb:movie:");
  const tvdb = show && imdb ? await deps.tvdbId(keys.tvdb, imdb).catch(() => null) : null;
  const tmdbNumber = Number(tmdb?.split(":")[2]);
  const whole = target.season == null;
  await Promise.all([
    whole && anime.anilist && ask("AniList", fromAnilist(anime.anilist, deps)),
    keys.tmdb && tmdb && ask("TMDB", fromTmdb(target, tmdb, keys.tmdb, deps)),
    keys.fanart &&
      (show ? tvdb : tmdbNumber) &&
      ask(
        "fanart.tv",
        deps
          .fanart(keys.fanart, show ? "tv" : "movies", show ? tvdb! : tmdbNumber)
          .then((files) => fromFanart(target, answered(files))),
      ),
    whole &&
      tvdb &&
      ask(
        "TheTVDB",
        deps.tvdb(keys.tvdb, tvdb).then((files) => fromTvdb(answered(files))),
      ),
    whole && imdb && ask("Metahub", fromMetahub(imdb)),
  ]);
  // Several anime share the number of one show: those keep their pictures apart.
  const own = !/^(kitsu|mal|anilist|anidb|simkl):/.test(target.id);
  return { failed, ids: own ? [imdb, tmdb].filter((id): id is string => !!id) : [] };
}

/** The languages there are pictures in: the person's own first, then the most common. */
export function languagesOf(picks: readonly ArtPick[], own: string): string[] {
  const count = new Map<string, number>();
  for (const { lang } of picks) if (lang) count.set(lang, (count.get(lang) ?? 0) + 1);
  const mine = own.split("-")[0].toLowerCase();
  const rank = (code: string) => (code === mine ? Infinity : count.get(code)!);
  return [...count.keys()].sort((a, b) => (rank(a) === rank(b) ? 0 : rank(b) - rank(a)));
}

export const showing = <T extends ArtPick>(picks: readonly T[], filter: string): readonly T[] =>
  filter === "all"
    ? picks
    : picks.filter((pick) => (filter === "none" ? pick.lang === null : pick.lang === filter));

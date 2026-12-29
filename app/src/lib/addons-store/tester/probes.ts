import { loadSourceEBookPage } from "@/lib/ebook/providers";
import { freeLibraryId, listEBookSources, type CatalogKind } from "@/lib/ebook/sources";
import { mangaSearchScore } from "@/lib/manga/search-relevance";
import { failureOf } from "@/lib/manga/source-failure";
import { listMangaSources, providerById } from "@/lib/manga/sources";
import { kindFor } from "@/lib/plugins";
import type { PluginView } from "@/lib/plugins/types";
import { toStreams } from "@/lib/streams/plugins/adapter";
import { runStreamPlugin } from "@/lib/streams/plugins/runtime";
import { settingsStillNeeded, settingsValuesFor } from "@/lib/streams/plugins/source";
import { streamPluginById } from "@/lib/streams/plugins/store";
import { PluginError, type StreamPluginRequest } from "@/lib/streams/plugins/types";
import type { SitePage } from "@/lib/addon-formats/grayjay";
import { askSite, siteAbilities } from "@/lib/video-sites/runtime";
import { SiteError } from "@/lib/video-sites/site-runner";
import { sitesSync } from "@/lib/video-sites/store";
import { TestFailure, type TestAnswer, type TestReason, type TestTarget } from "./model";
import type { Probe } from "./run";
import { countStreams, hostOfAddon, stremioProbe } from "./stremio";
import {
  ANIME,
  BOOKS,
  CLASSICS,
  COMICS,
  FILMS,
  idsOf,
  inTurn,
  MANGA,
  OPEN_BOOKS,
  SERIES,
  SITE_WORDS,
  WEB_NOVELS,
  type NamedTitle,
  type TestTitle,
  type VideoTitle,
} from "./titles";

const EACH_OF_MANY = 6;
/** Script add-ons ask their site for several pages each time, so they get one title at a time. */
const LANES = 1;

type MangaProvider = NonNullable<ReturnType<typeof providerById>>;

const nothing = async (): Promise<TestAnswer> => ({ count: 0, unit: "results" });
const UNSUPPORTED: Probe = {
  titles: [],
  lanes: 1,
  here: () => true,
  ask: nothing,
  unsupported: true,
};

/** What went wrong, from the words an add-on or a site left behind. */
export function reasonFrom(error: unknown): TestReason {
  if (error instanceof TestFailure) return error.why;
  if (error instanceof PluginError) return "unsupported";
  if (error instanceof SiteError) {
    if (error.type === "TooSlow") return "slow";
    if (/login/i.test(error.type)) return "key";
    if (/captcha/i.test(error.type)) return "blocked";
  }
  const why = failureOf(error);
  if (why !== "failed") return why;
  const text = error instanceof Error ? error.message : String(error ?? "");
  if (/too long to answer|in time/i.test(text)) return "slow";
  if (/could not be reached/i.test(text)) return "down";
  return "failed";
}

async function asFailure<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (signal.aborted) throw error;
    throw new TestFailure(reasonFrom(error));
  }
}

const pluginView = (kind: "stream" | "manga" | "ebook", id: string): PluginView | undefined =>
  kindFor(kind)
    .plugins()
    .find((one) => one.id === id);
const pluginIsOn = (kind: "stream" | "manga" | "ebook", id: string) => () => {
  const view = pluginView(kind, id);
  return !!view?.enabled && view.state !== "hidden-adult";
};

function requestFor(title: VideoTitle, settings: Record<string, unknown>, limitMs: number) {
  const ids = idsOf(title);
  const { anime, film } = title;
  return {
    type: film ? "movie" : "series",
    id: anime ? ids[0]! : ids.find((id) => id.startsWith("tt"))!,
    ids,
    imdbId: title.imdb,
    tmdb: { id: title.tmdb, kind: film ? "movie" : "tv" },
    title: title.title,
    year: title.year,
    season: film ? null : 1,
    episode: film ? null : 1,
    absoluteEpisode: film ? null : 1,
    settings,
    budgetMs: limitMs,
    ...(anime
      ? {
          anime: {
            anilistId: anime.anilist,
            malId: anime.mal,
            kitsuId: anime.kitsu,
            anidbId: anime.anidb,
            titles: { english: title.title, romaji: anime.romaji, native: anime.native },
            synonyms: [],
            format: film ? "MOVIE" : "TV",
            status: anime.episodes ? "FINISHED" : "RELEASING",
            episodeCount: anime.episodes || null,
            absoluteOffset: 0,
            startDate: { year: anime.date[0], month: anime.date[1], day: anime.date[2] },
            isAdult: false,
            episode: 1,
            anidbEpisodeId: 0,
          },
        }
      : {}),
  } as StreamPluginRequest;
}

function scriptProbe(id: string, target: TestTarget): Probe {
  const plugin = streamPluginById(id);
  if (!plugin) return UNSUPPORTED;
  const { covers } = target;
  const types = plugin.types.map((type) => type.toLowerCase());
  const says = (names: string[]) => names.some((name) => types.includes(name));
  const FILM = ["movie", "movies", "film"];
  const SHOW = ["series", "tv", "tvseries", "show", "shows"];
  const silent = !says(FILM) && !says(SHOW);
  const video = covers.includes("video") || (!covers.length && !says(["anime", "live"]));
  const films = video && (silent || says(FILM)) ? FILMS : [];
  const series = video && (silent || says(SHOW)) ? SERIES : [];
  const anime = covers.includes("anime") ? ANIME : [];
  const mixed = [films, series, anime].filter((list) => list.length).length > 1;
  const titles = inTurn([
    anime,
    mixed ? films.slice(0, EACH_OF_MANY) : films,
    mixed ? series.slice(0, EACH_OF_MANY) : series,
  ]);
  return {
    titles,
    lanes: LANES,
    unsupported: !titles.length,
    here: pluginIsOn("stream", id),
    ask: (title, signal, limitMs) =>
      asFailure(signal, async () => {
        const now = streamPluginById(id);
        if (!now) throw new TestFailure("failed");
        if (settingsStillNeeded(now).length) throw new TestFailure("key");
        const req = requestFor(title as VideoTitle, settingsValuesFor(now), limitMs);
        let outage: string | undefined;
        const raw = await runStreamPlugin(now, req, signal, limitMs, {
          outage: (text) => {
            outage = text;
          },
        });
        const answer = countStreams(
          toStreams(raw, {
            req,
            addonId: now.id,
            addonName: now.name,
            addonUrl: "",
            pluginName: now.name,
          }),
          title.kind,
        );
        // Many hand back an empty list where their site refused them.
        if (!answer.count && outage) throw new TestFailure(reasonFrom(new Error(outage)));
        return answer;
      }),
  };
}

function readingProbe(id: string, target: TestTarget, here: () => boolean): Probe {
  const comics = target.covers.includes("comics");
  const manga = target.covers.includes("manga") || !comics;
  const search = async (provider: MangaProvider, name: string) =>
    (await provider.search(name, 0))
      .map((one) => ({ one, score: mangaSearchScore(one, name) }))
      .filter(({ score }) => score >= 45)
      .sort((a, b) => b.score - a.score)[0]?.one;
  return {
    titles: inTurn([manga ? MANGA : [], manga && comics ? COMICS.slice(0, 4) : comics ? COMICS : []]),
    lanes: LANES,
    here,
    ask: (title, signal) =>
      asFailure(signal, async () => {
        // In the background: a site that wants to see a person first gets no window opened for it.
        const provider = providerById(id, true);
        if (!provider) throw new TestFailure("failed");
        const { other } = title as NamedTitle;
        const match =
          (await search(provider, title.title)) ??
          (other && !signal.aborted ? await search(provider, other) : undefined);
        signal.throwIfAborted();
        if (!match) return { count: 0, unit: "chapters" };
        return { count: (await provider.chapters(match.id)).length, unit: "chapters" };
      }),
  };
}

function bookProbe(providerId: string, titles: TestTitle[], here: () => boolean): Probe {
  return {
    titles,
    lanes: LANES,
    here,
    ask: (title, signal) =>
      asFailure(signal, async () => {
        let count = 0;
        let error: string | undefined;
        let asked = false;
        await loadSourceEBookPage(
          title.title,
          providerId,
          {},
          {
            onReport: (report) => {
              asked = true;
              count += report.count;
              error ??= report.error;
            },
          },
          undefined,
          { background: true, signal },
        );
        signal.throwIfAborted();
        if (!asked) throw new TestFailure("failed");
        if (!count && error) throw new TestFailure(reasonFrom(new Error(error)));
        return { count, unit: "results" };
      }),
  };
}

function siteProbe(id: string): Probe {
  return {
    titles: [],
    lanes: LANES,
    here: () => sitesSync().some((site) => site.id === id && !site.off),
    own: (signal) =>
      asFailure(signal, async () => {
        if (!(await siteAbilities(id, true)).search) throw new TestFailure("unsupported");
        return SITE_WORDS;
      }),
    ask: (title, signal) =>
      asFailure(signal, async () => {
        const page = await askSite<SitePage>(id, "search", { query: title.title }, signal, true);
        if (!Array.isArray(page?.items)) throw new TestFailure("changed");
        return { count: page.items.length, unit: "results" };
      }),
  };
}

/** How the add-on of a row is asked. The key says which part of Pier it belongs to. */
export function makeProbe(target: TestTarget): Probe {
  const cut = target.key.indexOf("|");
  const id = target.key.slice(cut + 1);
  switch (target.key.slice(0, cut)) {
    case "stremio":
      return target.addon ? stremioProbe({ ...target, addon: target.addon }) : UNSUPPORTED;
    case "stream":
      return scriptProbe(id, target);
    case "manga":
      return readingProbe(id, target, pluginIsOn("manga", id));
    case "source":
      return readingProbe(id, target, () => listMangaSources().some((one) => one.id === id));
    case "ebook": {
      const format = pluginView("ebook", id)?.format;
      return bookProbe(
        `plugin:${id}`,
        format === "lnreader" ? WEB_NOVELS : BOOKS,
        pluginIsOn("ebook", id),
      );
    }
    case "free": {
      const kind = id as "gutendex" | CatalogKind;
      return bookProbe(freeLibraryId(kind), kind === "unglue" ? OPEN_BOOKS : CLASSICS, () =>
        listEBookSources().some((one) => one.id === freeLibraryId(kind)),
      );
    }
    case "site":
      return siteProbe(id);
    default:
      return UNSUPPORTED;
  }
}

/** Asked by nearly every add-on for a title's name, and no site of theirs. */
const COMMON =
  /(^|\.)(themoviedb\.org|tmdb\.org|strem\.io|anilist\.co|kitsu\.(io|app)|jikan\.moe|githubusercontent\.com|cinemeta.*)$/i;

/** The sites an add-on asks, so that two add-ons of one site don't ask it at once. */
export function sitesOf(target: TestTarget): string[] {
  if (target.addon) return hostOfAddon(target.addon);
  const cut = target.key.indexOf("|");
  const kind = target.key.slice(0, cut);
  const id = target.key.slice(cut + 1);
  if (kind === "stream" || kind === "manga" || kind === "ebook") {
    const view = pluginView(kind, id);
    return [...(view?.hosts ?? []), ...(view?.learnedHosts ?? [])].filter(
      (host) => host && !host.includes("*") && !COMMON.test(host),
    );
  }
  return [];
}

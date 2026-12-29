import {
  addonAccepts,
  contentCatalogs,
  fetchAddonMeta,
  type Addon,
  type CatalogDef,
} from "@/lib/addons";
import { isErrorMeta, isSourceStream } from "@/lib/addon-error-card";
import { isAddonEnabled, loadInstalled } from "@/lib/addon-store";
import { addonBaseUrl, addonResourceUrl } from "@/lib/addon-url";
import { childIsOpen } from "@/lib/child-open";
import type { Meta } from "@/lib/cinemeta";
import { isLocalNetworkUrl } from "@/lib/local-network";
import { failureOf, failureOfStatus } from "@/lib/manga/source-failure";
import { mangaSearchScore } from "@/lib/manga/search-relevance";
import { allowDirectHost, safeFetch, safeFetchLocal } from "@/lib/safe-fetch";
import { fetchAddonStreams, type AddonFailure } from "@/lib/streams/addons";
import { parseStream } from "@/lib/streams/parser";
import type { Stream } from "@/lib/streams/types";
import { isAdultManifest, isAdultText } from "../adult-filter";
import {
  TestFailure,
  type CatalogSize,
  type TestAnswer,
  type TestKind,
  type TestReason,
  type TestTarget,
} from "./model";
import { tidyNames } from "./names";
import type { Probe } from "./run";
import {
  ANIME,
  FILMS,
  idsOf,
  inTurn,
  SERIES,
  SUBTITLED,
  type NamedTitle,
  type TestTitle,
  type VideoTitle,
} from "./titles";

const LANES = 2;
const EACH_OF_MANY = 6;
const OWN_TITLES = 5;
/** Lists that are read to say how large they are. */
const LISTS = 8;
const LISTS_AS_TITLES = 10;

/** The best picture first. What names none says nothing, so it isn't in here. */
const PICTURES = ["4K", "1440p", "1080p", "720p", "480p"];
const DUB = /\bdub(?:bed|s)?\b|\b(?:dual|multi)[\s._-]?audio\b|\benglish[\s._-]audio\b/i;
const SUB = /\b(?:soft|hard|multi|eng(?:lish)?)?[\s._-]?sub(?:bed|s|title[sd]?)?\b|\bvostfr\b/i;
/** A made-up row in place of streams, asking to be set up first. */
const WANTS_KEY =
  /\bapi[\s_-]?(?:key|token)s?\b|\b(?:invalid|missing|expired|wrong|no) (?:key|token|account|password)\b|\b(?:log|sign)[\s-]?in\b|\bnot (?:configured|logged in|authori[sz]ed)\b|\b(?:re)?configure\b|\bsubscri(?:be|ption)\b/i;

const words = (stream: Stream): string =>
  [stream.name, stream.title, stream.description, stream.behaviorHints?.filename]
    .filter((one) => one && typeof one === "string")
    .join(" ");

/** What a title's streams come to. Nothing is opened: the text of each is all that is read. */
export function countStreams(streams: Stream[], kind: TestKind): TestAnswer {
  const real = streams.filter(isSourceStream);
  const pictureOf = (one: Stream): number => {
    try {
      return PICTURES.indexOf(parseStream(one).resolution as string);
    } catch {
      // One row that can't be read says nothing about the others.
      return -1;
    }
  };
  if (real.length > 0 && real.length <= 3) {
    if (real.every((one) => !one.infoHash && WANTS_KEY.test(words(one))))
      throw new TestFailure("key");
  }
  const pictures = real.map(pictureOf);
  const best = Math.min(...pictures.filter((at) => at >= 0));
  return {
    count: real.length,
    unit: "streams",
    ...(Number.isFinite(best) ? { best: PICTURES[best] } : {}),
    ...(kind === "anime"
      ? {
          dub: real.some((one) => DUB.test(words(one))),
          sub: real.some((one) => SUB.test(words(one))),
        }
      : {}),
  };
}

function reasonOfFailure({ code, status }: AddonFailure): TestReason | undefined {
  if (status === 404 || status === 410) return undefined;
  if (status === 401) return "key";
  if (code === "timeout") return "slow";
  if (code === "blocked") return "blocked";
  if (status && status >= 400) return failureOfStatus(status) as TestReason;
  // It answered, but with something that isn't a list of streams.
  if (status) return code === "http" ? "failed" : "changed";
  return "down";
}

async function askJson(url: string, signal: AbortSignal): Promise<Record<string, unknown> | null> {
  const local = isLocalNetworkUrl(url);
  let answer: Response;
  try {
    if (!local) allowDirectHost(url);
    answer = await (local ? safeFetchLocal : safeFetch)(url, {
      signal,
      headers: { Accept: "application/json, text/plain, */*" },
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new TestFailure(failureOf(error, "down"));
  }
  if (answer.status === 404 || answer.status === 410) return null;
  if (answer.status === 401) throw new TestFailure("key");
  const why = failureOfStatus(answer.status);
  if (why) throw new TestFailure(why);
  let json: unknown;
  try {
    json = await answer.json();
  } catch (error) {
    if (signal.aborted) throw error;
    throw new TestFailure("changed");
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) throw new TestFailure("changed");
  return json as Record<string, unknown>;
}

function listIn<T>(json: Record<string, unknown> | null, name: string): T[] {
  if (!json || json[name] === undefined || json[name] === null) return [];
  if (!Array.isArray(json[name])) throw new TestFailure("changed");
  return (json[name] as unknown[]).filter((one) => !!one && typeof one === "object") as T[];
}

const extrasOf = (list: CatalogDef) => list.extra ?? [];
const canSearch = (list: CatalogDef): boolean =>
  extrasOf(list).some((one) => one.name === "search") || !!list.extraSupported?.includes("search");

/** The address of a list as it opens, or null for one that has to be told something first. */
function pathOf(list: CatalogDef, search?: string): string | null {
  const parts: string[] = [];
  for (const one of extrasOf(list)) {
    if (!one.isRequired || one.name === "search") {
      if (one.isRequired && !search) return null;
      continue;
    }
    if (!one.options?.[0]) return null;
    parts.push(`${encodeURIComponent(one.name)}=${encodeURIComponent(one.options[0])}`);
  }
  if (search) parts.push(`search=${encodeURIComponent(search)}`);
  return `catalog/${list.type}/${list.id}${parts.length ? `/${parts.join("&")}` : ""}.json`;
}

const kindOfType = (type: string): TestKind =>
  /^(tv|channel|channels|live|events?)$/i.test(type)
    ? "live"
    : /anime/i.test(type)
      ? "anime"
      : type === "movie"
        ? "films"
        : "series";

const typeOf = (title: VideoTitle): "movie" | "series" => (title.film ? "movie" : "series");

export function stremioProbe(target: TestTarget & { addon: Addon }): Probe {
  const { addon, covers } = target;
  const { manifest, transportUrl } = addon;
  const base = addonBaseUrl(transportUrl);
  const url = (path: string) => addonResourceUrl(base, path);
  const wasHere = loadInstalled().some((one) => one.transportUrl === transportUrl);
  const needsSetup = manifest.behaviorHints?.configurationRequired === true;
  const lists = contentCatalogs(addon).filter(
    (list) => typeof list.name === "string" && !isAdultText(`${list.name} ${list.id}`),
  );
  const tidy = tidyNames(transportUrl);
  const has = (name: string): boolean =>
    (manifest.resources ?? []).some((one) => (typeof one === "string" ? one : one.name) === name);
  let everFound = false;

  const metasOf = async (path: string, signal: AbortSignal): Promise<Meta[]> =>
    // One item with an odd name is left out, whatever it is. The others still count.
    listIn<Record<keyof Meta, unknown>>(await askJson(url(path), signal), "metas")
      .filter((one) => [one.id, one.name].every((part) => /^(string|number)$/.test(typeof part)))
      .map((one) => ({ ...one, id: String(one.id), name: String(one.name) }) as Meta)
      .filter((one) => one.id && one.name && !isErrorMeta(one) && !isAdultText(one.name));

  const size = async (signal: AbortSignal): Promise<CatalogSize | undefined> => {
    const open = lists.filter((list) => pathOf(list));
    const ids = new Set<string>();
    let counted = 0;
    for (const list of open.slice(0, LISTS)) {
      try {
        for (const one of await metasOf(pathOf(list)!, signal)) ids.add(one.id);
        counted += 1;
      } catch (error) {
        if (signal.aborted) break;
        // The titles were asked for already, so one refused list is where this stops.
        if (error instanceof TestFailure && ["busy", "blocked", "key"].includes(error.why)) break;
      }
    }
    return counted ? { lists: open.length, counted, titles: ids.size } : undefined;
  };

  const shared: Omit<Probe, "titles" | "ask"> = {
    lanes: LANES,
    local: isLocalNetworkUrl(base),
    here: () =>
      isAddonEnabled(transportUrl) &&
      (!wasHere || loadInstalled().some((one) => one.transportUrl === transportUrl)) &&
      !(childIsOpen() && isAdultManifest(manifest)),
    ...(lists.length ? { size } : {}),
  };
  /** One that has to be set up and gives nothing at all is waiting for that. */
  const orSetup = (answer: TestAnswer): TestAnswer => {
    if (answer.count > 0) everFound = true;
    else if (needsSetup && !everFound) throw new TestFailure("key");
    return answer;
  };
  const probe = (titles: TestTitle[], ask: Probe["ask"], more: Partial<Probe> = {}): Probe => ({
    ...shared,
    ...more,
    titles,
    ask: async (...how) => orSetup(await ask(...how)),
  });

  const acceptedIds = (resource: string, title: VideoTitle): string[] =>
    idsOf(title).filter((id) => addonAccepts(addon, resource, typeOf(title), id));
  /** Films, series and anime, as far as the add-on says it takes them. */
  const videoTitles = (resource: string): VideoTitle[] => {
    const takes = (list: VideoTitle[], anime: boolean) =>
      list.filter((title) =>
        acceptedIds(resource, title).some((id) => anime || !/^(kitsu|mal|ani)/.test(id)),
      );
    const onlyAnime = covers.includes("anime") && !covers.includes("video");
    const knowsAnime =
      covers.includes("anime") ||
      ANIME.some((title) => acceptedIds(resource, title).some((id) => /^(kitsu|mal|ani)/.test(id)));
    const films = onlyAnime ? [] : takes(FILMS, false);
    const series = onlyAnime ? [] : takes(SERIES, false);
    const anime = knowsAnime ? takes(ANIME, true) : [];
    const kinds = [films, series, anime].filter((list) => list.length).length;
    return inTurn([
      anime,
      kinds > 1 ? films.slice(0, EACH_OF_MANY) : films,
      kinds > 1 ? series.slice(0, EACH_OF_MANY) : series,
    ]);
  };

  const streamsOf = async (
    type: string,
    id: string,
    kind: TestKind,
    signal: AbortSignal,
    limitMs: number,
  ): Promise<TestAnswer> => {
    let failure: AddonFailure | undefined;
    const streams = await fetchAddonStreams(
      [addon],
      { type, ids: [id] },
      signal,
      undefined,
      (progress) => {
        failure = progress.failures?.[0];
      },
      limitMs,
    );
    signal.throwIfAborted();
    const answer = countStreams(streams, kind);
    const why = answer.count || !failure ? undefined : reasonOfFailure(failure);
    if (why) throw new TestFailure(why);
    return answer;
  };

  if (has("stream")) {
    const titles = videoTitles("stream");
    if (titles.length)
      return probe(titles, async (title, signal, limitMs) => {
        const video = title as VideoTitle;
        const [first, ...others] = acceptedIds("stream", video);
        const answer = await streamsOf(typeOf(video), first!, video.kind, signal, limitMs);
        // Some know an anime by its IMDb number only, whatever they say.
        const other = others.find((id) => id.startsWith("tt"));
        return answer.count || !other
          ? answer
          : streamsOf(typeOf(video), other, video.kind, signal, limitMs);
      });

    // It only knows its own channels or titles, so a few of those are tried.
    const own = async (signal: AbortSignal): Promise<TestTitle[]> => {
      const found: NamedTitle[] = [];
      for (const list of lists.filter((one) => pathOf(one)).slice(0, 3)) {
        if (found.length >= OWN_TITLES) break;
        for (const one of await metasOf(pathOf(list)!, signal)) {
          const type = (typeof one.type === "string" && one.type) || list.type;
          if (found.length >= OWN_TITLES) break;
          if (found.some((had) => had.own!.id === one.id)) continue;
          let id = one.id;
          if (kindOfType(type) === "series" || kindOfType(type) === "anime") {
            const meta = has("meta") ? await fetchAddonMeta(base, type, id) : null;
            signal.throwIfAborted();
            id = meta?.videos?.[0]?.id ?? id;
          }
          const title = tidy(one.name);
          if (title) found.push({ kind: kindOfType(type), title, own: { type, id } });
        }
      }
      return found;
    };
    if (lists.some((list) => pathOf(list)))
      return probe(
        [],
        (title, signal, limitMs) => {
          const { type, id } = (title as NamedTitle).own!;
          return streamsOf(type, id, title.kind, signal, limitMs);
        },
        { own },
      );
    return { ...shared, titles: [], ask: nothing, unsupported: !needsSetup, ...asksForSetup() };
  }

  const searchable = lists.filter((list) => canSearch(list) && pathOf(list, "x"));
  if (searchable.length) {
    const forTitle = (title: VideoTitle): CatalogDef | undefined =>
      searchable.find((list) => title.kind === "anime" && /anime/i.test(list.type)) ??
      searchable.find((list) => list.type === typeOf(title));
    const onlyAnime = covers.includes("anime") && !covers.includes("video");
    const anime = covers.includes("anime") ? ANIME.filter(forTitle) : [];
    const films = onlyAnime ? [] : FILMS.filter(forTitle).slice(0, EACH_OF_MANY);
    const series = onlyAnime ? [] : SERIES.filter(forTitle).slice(0, EACH_OF_MANY);
    const titles = inTurn([anime, films, series]);
    if (titles.length)
      return probe(titles, async (title, signal) => {
        const video = title as VideoTitle;
        const metas = await metasOf(pathOf(forTitle(video)!, video.title)!, signal);
        const match = metas.some((meta) =>
          [video.title, video.anime?.romaji].some(
            (name) => name && mangaSearchScore({ title: meta.name }, name) >= 45,
          ),
        );
        return { count: match ? metas.length : 0, unit: "results" };
      });
  }

  const open = lists.filter((list) => pathOf(list));
  if (open.length) {
    const named: NamedTitle[] = open.slice(0, LISTS_AS_TITLES).map((list) => ({
      kind: "lists",
      title: tidy(list.name) ?? list.type,
      own: { type: list.type, id: pathOf(list)! },
    }));
    const ids = new Set<string>();
    let counted = 0;
    return probe(
      named,
      async (title, signal) => {
        const metas = await metasOf((title as NamedTitle).own!.id, signal);
        counted += 1;
        for (const one of metas) ids.add(one.id);
        return { count: metas.length, unit: "titles" };
      },
      // They have all been read by then.
      { size: async () => ({ lists: open.length, counted, titles: ids.size }) },
    );
  }

  if (has("subtitles")) {
    const titles = SUBTITLED.filter((title) => acceptedIds("subtitles", title).length);
    return probe(titles, async (title, signal) => {
      const video = title as VideoTitle;
      const accepted = acceptedIds("subtitles", video);
      const id = accepted.find((one) => one.startsWith("tt")) ?? accepted[0]!;
      const found = listIn<{ url?: string; lang?: string }>(
        await askJson(url(`subtitles/${typeOf(video)}/${id}.json`), signal),
        "subtitles",
      ).filter((one) => one.url);
      return {
        count: found.length,
        unit: "subtitles",
        langs: [
          ...new Set(
            found.flatMap(({ lang }) => (typeof lang === "string" && tidy(lang)) || []),
          ),
        ],
      };
    });
  }

  if (has("meta")) {
    const titles = videoTitles("meta");
    if (titles.length)
      return probe(titles, async (title, signal) => {
        const video = title as VideoTitle;
        const parts = acceptedIds("meta", video)[0]!.split(":");
        const id = parts.slice(0, parts[0]!.startsWith("tt") ? 1 : 2).join(":");
        const json = await askJson(url(`meta/${typeOf(video)}/${id}.json`), signal);
        const meta = json?.meta as Meta | null | undefined;
        return { count: meta?.name && !isErrorMeta(meta) ? 1 : 0, unit: "details" };
      });
  }
  return { ...shared, titles: [], ask: nothing, unsupported: true };

  /** One that can't be used before it is set up may not say what it has until then. */
  function asksForSetup(): Partial<Probe> {
    if (!needsSetup) return {};
    return {
      own: async () => {
        throw new TestFailure("key");
      },
    };
  }
}

const nothing = async (): Promise<TestAnswer> => ({ count: 0, unit: "results" });

export const hostOfAddon = (addon: Addon): string[] => {
  try {
    return [new URL(addonBaseUrl(addon.transportUrl)).host];
  } catch {
    return [];
  }
};

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "@/components/studio";
import { useT } from "@/lib/i18n";
import { sizeImageUrl } from "@/lib/img-size";
import type { TvdbCollectionHit } from "@/lib/providers/tvdb-collections";
import type { SearchPerson, SearchResults } from "@/lib/search";
import { tmdbImdbId } from "@/lib/providers/tmdb/tmdb-imdb-resolve";
import { useSettings } from "@/lib/settings";
import { columnsFor, unsureIds, libraryMatches, mosaic, stepResults, type Stand } from "@/lib/search-wall";
import { useEnabledPlaylists } from "@/lib/iptv/playlists-store";
import { useParental } from "@/lib/parental";
import { useView } from "@/lib/view";
import { requestMusicSearch } from "@/lib/music/navigation";
import { TYPE_LABEL, type StudioSearchGroup, type StudioSearchType } from "../studio-search";
import { useKnownTitles } from "./known-titles";
import {
  metaTile,
  ownTile,
  personTile,
  resultTiles,
  type ResultActions,
  type ResultTile,
} from "./result-tiles";
import { Hero, Tile, tint } from "./tile";
import { NothingFound } from "./nothing-found";

/** How many tiles show before "Show more". */
const FIRST = 24;
/** Up to this many the block of tiles closes; more are a wall with an open end. */
const FEW = 14;
/** The longest wait for whether a title found is the one in the library. */
const ID_WAIT = 1500;
/** After the first answer, how long to wait for the others before the page is laid out. */
const GATHER = 400;

export function WallResults({
  query,
  results: answers,
  done: answeredAll,
  searching,
  noResults,
  unavailable,
  collections,
  group,
  type,
  addon,
  online,
  person,
  part,
  enter,
  commit,
  onOpenPerson,
  onOpenCollection,
  onEverything,
  onPick,
  onNothing,
  onlineSwitch,
  more,
}: {
  query: string;
  results: SearchResults | null;
  done: boolean;
  /** Something, an add-on for example, may still answer. */
  searching: boolean;
  noResults: boolean;
  unavailable: boolean;
  collections: TvdbCollectionHit[];
  group: StudioSearchGroup;
  type: StudioSearchType | null;
  addon: string | null;
  online: boolean;
  person: SearchPerson | null;
  part?: { name: string; onOpen: () => void };
  /** What Enter in the search field opens. */
  enter: RefObject<(() => void) | null>;
  commit: () => void;
  onOpenPerson: (person: SearchPerson) => void;
  onOpenCollection: (hit: TvdbCollectionHit) => void;
  onEverything: () => void;
  onPick: (query: string) => void;
  onNothing: (nothing: boolean) => void;
  onlineSwitch: ReactNode;
  /** The parts that are lists of their own: franchises and add-ons. */
  more: ReactNode;
}) {
  const t = useT();
  const { openMeta, openManga, openEBook, openPlayer, setView } = useView();
  const { own, offline } = useKnownTitles();
  // Offline only their own titles count, also when "offline" is their own choice.
  const results = offline ? null : answers;
  const done = answeredAll || offline;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1320);
  const [all, setAll] = useState(false);
  const scope = JSON.stringify([query, group, type, addon, online]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => el.clientWidth > 0 && setWidth(el.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useEffect(() => setAll(false), [scope]);

  // The first answer starts a short wait, so the page is laid out once with most of it there.
  const [gathered, setGathered] = useState<string | null>(null);
  const answered = !!results;
  useEffect(() => {
    if (!answered) return;
    const timer = window.setTimeout(() => setGathered(query), GATHER);
    return () => window.clearTimeout(timer);
  }, [answered, query]);

  const latest = useRef({ commit, onOpenPerson, onOpenCollection });
  latest.current = { commit, onOpenPerson, onOpenCollection };
  const go = useMemo((): ResultActions => {
    const leaving =
      <A extends unknown[]>(run: (...args: A) => void) =>
      (...args: A) => {
        latest.current.commit();
        run(...args);
      };
    return {
      openMeta: leaving(openMeta),
      openManga: leaving(openManga),
      openEBook: leaving(openEBook),
      openSports: leaving(() => setView("sports")),
      openMusic: leaving((hit) => {
        requestMusicSearch(
          hit.kind === "artist" ? hit.title : `${hit.title} ${hit.subtitle}`.trim(),
        );
        setView("music");
      }),
      openPerson: (one) => latest.current.onOpenPerson(one),
      openCollection: (hit) => latest.current.onOpenCollection(hit),
      playChannel: leaving((hit) =>
        openPlayer({
          meta: {
            id: `iptv:${hit.channelId}`,
            type: "tv",
            name: hit.name,
            poster: hit.logo ?? undefined,
            logo: hit.logo ?? undefined,
            background: hit.logo ?? undefined,
            description: hit.group ? `Live channel · ${hit.group}` : "Live channel",
            releaseInfo: "Live",
          },
          url: hit.url,
          title: hit.name,
          subtitle: hit.group ?? "Live",
          notWebReady: true,
        }),
      ),
    };
  }, [openMeta, openManga, openEBook, openPlayer, setView]);

  // Grows with every id looked up, so the tiles learn it.
  const [asked, setAsked] = useState<string[]>([]);
  const { tmdbKey } = useSettings().settings;
  const known = useMemo(() => {
    if (addon || group === "listen") return [];
    return libraryMatches(query, own)
      .filter((one) => {
        const of: StudioSearchType =
          one.kind === "manga"
            ? "manga"
            : one.kind === "book"
              ? "ebooks"
              : one.meta?.type === "movie"
                ? "movies"
                : "shows";
        if (type) return type === of;
        return group === "all" || (group === "read") === (one.kind !== "title");
      })
      .map((one) => ownTile(one, t, go));
  }, [query, own, group, type, addon, t, go, asked]);
  const found = useMemo(
    () =>
      results
        ? resultTiles({ results, collections, group, type, addon, online, t, go })
        : [],
    [results, collections, group, type, addon, online, t, go, asked],
  );
  const top = useMemo((): ResultTile | null => {
    if (addon) return null;
    if (person && ((group === "all" && !type) || type === "people")) return personTile(person, t, go);
    const best = results?.topMatch;
    if (!best || group === "read" || group === "listen") return null;
    if (type && type !== (best.kind === "movie" ? "movies" : "shows")) return null;
    const kind = best.kind === "movie" ? t("Movie") : t("Series");
    const tile = metaTile(best.meta, kind, go);
    // Their own copy of it knows the episode to go on with.
    const mine = own.find((one) => one.from === "continue" && one.id === best.meta.id);
    return {
      ...tile,
      wide: best.backdrop ?? tile.wide,
      overview: best.overview ?? tile.overview,
      next: mine?.next,
    };
  }, [results, person, group, type, addon, own, t, go, asked]);

  // A title of theirs and one found can have one name: until the ids tell, the one found waits.
  const unsure =
    tmdbKey && !offline
      ? unsureIds(known, top ? [top, ...found] : found).filter((id) => !asked.includes(id))
      : [];
  const asking = unsure.join();
  useEffect(() => {
    if (!asking) return;
    let alive = true;
    const ids = asking.split(",");
    const learned = () => alive && setAsked((old) => [...new Set([...old, ...ids])]);
    const timer = window.setTimeout(learned, ID_WAIT);
    void Promise.allSettled(ids.map((id) => tmdbImdbId(tmdbKey, id))).then(learned);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [asking, tmdbKey]);

  const stand = useRef<Stand<ResultTile> | null>(null);
  const [held, setHeld] = useState(false);
  const hold = useCallback((on: boolean) => setHeld(on), []);
  const now = stepResults(stand.current, {
    scope,
    known,
    found: asking ? found.filter((one) => !unsure.includes(one.key)) : found,
    top: top && unsure.includes(top.key) ? null : top,
    ready:
      !asking &&
      (done || (answered && gathered === query) || (offline && known.length > 0)),
    done,
    held,
  });
  useLayoutEffect(() => {
    stand.current = now;
  });
  const fresh = now.scope === scope;
  // At the end the block closes. The large tile's buttons lie at its bottom, so not under the mouse.
  const closed = useRef<string | null>(null);
  if (fresh && done && !searching && !asking && (!held || !now.hero)) closed.current = scope;
  else if (!fresh) closed.current = null;
  const { hero } = now;
  useLayoutEffect(() => {
    enter.current = fresh && hero ? hero.open : null;
    return () => {
      enter.current = null;
    };
  }, [enter, fresh, hero]);

  const waiting = !done && !offline;
  const shown = all ? now.tiles : now.tiles.slice(0, FIRST);
  // The place for the best match is kept while it is looked for, so nothing has to move for it.
  const heroPlace = !!hero || (waiting && !now.composed) || (waiting && !!results);
  const close = closed.current === scope && shown.length === now.tiles.length && shown.length <= FEW;
  // How large the tiles are is decided once, with the first full page, so nothing moves later.
  const columns = useRef<{ scope: string; most: number } | null>(null);
  if (fresh && now.composed && columns.current?.scope !== scope)
    columns.current = { scope, most: columnsFor(now.tiles.length) };
  const most = columns.current?.most ?? 12;
  const laid = useMemo(
    () =>
      mosaic(
        width,
        shown.map((one) => one.shape),
        heroPlace,
        close,
        most,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [width, heroPlace, close, most, shown.map((one) => one.shape).join()],
  );
  const noLiveTv = useEnabledPlaylists().length === 0 && !useParental().hiddenTabs.liveTv;
  const empty = !hero && now.tiles.length === 0;
  const nothingHere = fresh && done && !asking && empty;

  const nothing = nothingHere && (noResults || offline) && !type && group === "all" && !addon;
  useLayoutEffect(() => {
    onNothing(nothing);
    return () => onNothing(false);
  }, [onNothing, nothing]);
  if (nothing)
    return (
      <div ref={box}>
        <NothingFound query={query} onPick={onPick} go={go} onlineSwitch={onlineSwitch} />
        {more}
      </div>
    );
  // A poster has letters on it, so only a wide picture lies behind the page.
  const glow = hero?.wide;
  return (
    <div ref={box} data-wall-results data-old={!fresh || undefined}>
      {/* The best match's own colours behind the page: its smallest picture, stretched. No blur. */}
      {glow && <img key={glow} aria-hidden alt="" className="sw-glow" src={sizeImageUrl(glow, 92)} onError={(e) => void (e.currentTarget.hidden = true)} />}
      {hero && !glow && (
        <div aria-hidden className="sw-glow" style={{ background: tint(hero.name) }} />
      )}
      {fresh && unavailable && (
        <p className="sw-note">
          {empty
            ? t("TMDB is temporarily unavailable. Try your search again shortly.")
            : t("TMDB is temporarily unavailable, so these results may be incomplete.")}
        </p>
      )}
      {offline && (
        <p className="sw-note">
          {t("You're offline. Only titles from your library and this computer show up.")}
        </p>
      )}
      {nothingHere ? (
        !unavailable && (
          <div className="sw-nothing-here">
            <p>
              {type
                ? t("Nothing called “{query}” in {name}.", { query, name: t(TYPE_LABEL[type]) })
                : t("Nothing called “{query}” here.", { query })}
            </p>
            {(type || addon || group !== "all") && (
              <Button variant="secondary" onClick={onEverything}>
                {t("Show everything")}
              </Button>
            )}
          </div>
        )
      ) : (
        <div className="sw-mosaic" style={{ height: laid.height }}>
          {hero && laid.hero ? (
            <Hero one={hero} box={laid.hero} part={person ? undefined : part} onHold={hold} onPlay={commit} />
          ) : (
            laid.hero && (
              <div
                aria-hidden
                className="sw-tile sw-hero sw-wait"
                style={{ width: laid.hero.w, height: laid.hero.h }}
              />
            )
          )}
          {shown.map((one, i) => (
            <Tile key={one.key} one={one} box={laid.tiles[i]} at={i} />
          ))}
        </div>
      )}
      {noLiveTv && !nothingHere && [hero, ...shown].some((one) => one?.key.startsWith("sports:")) && (
        <button
          type="button"
          className="sw-link sw-live"
          onClick={() => {
            commit();
            setView("live");
          }}
        >
          {t("Set up Live TV to watch these events.")}
        </button>
      )}
      {now.tiles.length > shown.length && (
        <div className="sw-show-more">
          <Button variant="secondary" onClick={() => setAll(true)}>
            {t("Show more")}
          </Button>
        </div>
      )}
      {fresh && more}
    </div>
  );
}

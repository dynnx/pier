import { kindsOff, sectionOf } from "@/lib/streams/source-kinds";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  isDownloadOf,
  pickLanguage,
  setAnimeSource,
  useKnownStreams,
  useSourceChoice,
} from "@/lib/anime-source";
import type { Meta } from "@/lib/cinemeta";
import { useDownloads } from "@/lib/download/downloads-store";
import { useT } from "@/lib/i18n";
import { useLocalLibrary } from "@/lib/local-library";
import { resolveLocalPlayVersions } from "@/lib/local-library/playback";
import type { KitsuEpisode } from "@/lib/providers/kitsu";
import { useSettings } from "@/lib/settings";
import type { SpoilerMask } from "@/lib/spoilers";
import { parseLanguages } from "@/lib/streams/parser/parser-language";
import { useView, type PlayEpisode } from "@/lib/view";
import { isUpcomingDate } from "../helpers";
import { EpisodePlace } from "./episode-place";
import { FilmFactsLine, type FilmFacts } from "./film-about";
import { LocalEpisodes } from "./local-episodes";
import { LanguagePicker } from "@/components/language-picker/language-picker";
import { languagesFound } from "@/lib/my-languages/spoken";
import { SourceLine } from "./source-line";

/** An episode of a normal series, with exactly what its own card plays. */
export type TitleEpisode = KitsuEpisode & { play: PlayEpisode };

/** The same shape for a card's episode as for an anime one, so the parts are the same. */
export function titleEpisode(
  play: PlayEpisode,
  rest: { title?: string; airdate?: string | null; number?: number },
): TitleEpisode {
  return {
    id: play.season * 100000 + play.episode,
    number: rest.number ?? play.episode,
    seasonNumber: play.season,
    title: rest.title ?? play.name ?? "",
    synopsis: play.overview ?? "",
    thumbnail: play.still ?? null,
    airdate: rest.airdate ?? null,
    length: play.runtime ?? null,
    play,
  } as TitleEpisode;
}

const playOf = (ep: KitsuEpisode) => (ep as TitleEpisode).play;
const NO_EPISODES: TitleEpisode[] = [];
const ROWS = 60;

/**
 * The row "All, Local library, Torrent streaming, Online streaming" for a normal series or a film:
 * the parts of the anime page around the list that is there already.
 */
export function TitleSources({
  meta,
  imdbId,
  film = false,
  about,
  season = "film",
  episodes = NO_EPISODES,
  next,
  waiting,
  facts,
  progressFor,
  spoilerFor,
  onContextMenu,
  searching = false,
  children,
}: {
  meta: Meta;
  imdbId?: string | null;
  film?: boolean;
  /** What the film is, under its sources. */
  about?: FilmFacts;
  /** Which season the episodes are of. */
  season?: string;
  episodes?: TitleEpisode[];
  /** The episode that comes next, where it is known; a list can hold several seasons. */
  next?: { season?: number; episode: number } | null;
  /** How many episodes are still on their way. */
  waiting?: number;
  facts?: string;
  progressFor?: (ep: TitleEpisode) => { ratio: number; watched: boolean };
  spoilerFor?: (ep: TitleEpisode) => SpoilerMask;
  onContextMenu?: (e: React.MouseEvent, ep: TitleEpisode) => void;
  /** What is shown is the results of a search, not the season. */
  searching?: boolean;
  children?: ReactNode;
}) {
  const t = useT();
  const { settings } = useSettings();
  const off = useMemo(() => kindsOff(settings), [settings]);
  const { player, openPlayer } = useView();
  const { source, on, kinds, kind } = useSourceChoice(meta.id, true);
  const language = settings.animeAudioSwitch ? (source.language ?? null) : null;
  const [rows, setRows] = useState(false);

  const self = useMemo<TitleEpisode[]>(
    () => (film ? [{ id: 0, number: 0, title: meta.name } as TitleEpisode] : NO_EPISODES),
    [film, meta.name],
  );
  const listed = film ? self : episodes;
  // Nobody has an episode that was not shown yet, so none is looked for.
  const upcoming = (ep?: TitleEpisode) => !!ep && isUpcomingDate(ep.airdate);
  const wanted =
    episodes.find(
      (ep) =>
        ep.play.episode === next?.episode &&
        (next.season == null || ep.play.season === next.season),
    ) ?? episodes[0];
  const first = film || upcoming(wanted) ? undefined : wanted;

  const files = useLocalLibrary();
  const saved = useDownloads();
  const filesOf = useCallback(
    (m: Meta, ep?: PlayEpisode) => resolveLocalPlayVersions(m, ep ?? null, imdbId),
    [imdbId],
  );
  const here = useMemo(
    () =>
      listed.filter((ep) => {
        const play = film ? undefined : ep.play;
        return (
          (files.length > 0 && filesOf(meta, play).length > 0) ||
          saved.some((d) => d.status === "done" && isDownloadOf(d, [meta.id], play))
        );
      }).length,
    [listed, film, files, saved, filesOf, meta],
  );

  const playing = player && player.pageDocked !== undefined ? player.episode : undefined;
  const asked =
    playing && !film
      ? (episodes.find(
          (ep) => ep.play.season === playing.season && ep.play.episode === playing.episode,
        ) ?? first)
      : first;
  const known = useKnownStreams(meta, asked?.play);
  const there = useMemo(() => {
    const of =
      kind === "local"
        ? filesOf(meta, asked?.play).map((f) => ({ audioLanguages: parseLanguages(f.filename) }))
        : known.filter((s) => kind === "all" || sectionOf(s, off, kind) === kind);
    return languagesFound(of);
  }, [kind, known, off, files, filesOf, meta, asked]);

  const [shown, setShown] = useState(ROWS);
  useEffect(() => setShown(ROWS), [season, meta.id]);
  const end = useRef<HTMLDivElement>(null);
  const more = !film && kind === "local" && rows && shown < episodes.length;
  useEffect(() => {
    if (!more || !end.current) return;
    const io = new IntersectionObserver(
      (seen) => seen.some((s) => s.isIntersecting) && setShown((n) => n + ROWS),
      { rootMargin: "600px" },
    );
    io.observe(end.current);
    return () => io.disconnect();
  }, [more, shown]);

  const progress = (ep: KitsuEpisode) =>
    progressFor?.(ep as TitleEpisode) ?? { ratio: 0, watched: false };
  const spoiler = spoilerFor && ((ep: KitsuEpisode) => spoilerFor(ep as TitleEpisode));
  const menu =
    onContextMenu &&
    ((e: React.MouseEvent, ep: KitsuEpisode) => onContextMenu(e, ep as TitleEpisode));

  const line = (
    <SourceLine
      kind={kind}
      kinds={kinds}
      files={here}
      facts={facts}
      onKind={(k) => setAnimeSource(meta.id, { kind: k })}
    />
  );
  return (
    <div data-title-sources={film ? "film" : "series"} className="flex min-w-0 flex-col gap-4">
      {!film && line}
      <EpisodePlace
        line={film && line}
        anime={false}
        film={film}
        playOf={playOf}
        imdbId={imdbId}
        kind={kind}
        order={on}
        season={season}
        meta={meta}
        episodes={episodes}
        first={first}
        audio={language}
        pick={source.picks?.[kind] ?? null}
        onPick={(pick) => setAnimeSource(meta.id, { picks: { ...source.picks, [kind]: pick } })}
        voices={
          settings.animeAudioSwitch &&
          (there.size > 0 || language) && (
            <LanguagePicker
              value={language}
              own={settings.preferredLanguages ?? []}
              found={there}
              onChange={(l) => pickLanguage(meta.id, l)}
            />
          )
        }
        filesOf={filesOf}
        progressFor={progress}
        spoilerFor={spoiler}
        waiting={waiting}
        onContextMenu={menu}
        listOnly={searching}
        head={
          kind === "local" && (
            <LocalEpisodes
              anime={false}
              film={film}
              filesOf={filesOf}
              playOf={playOf}
              meta={meta}
              episodes={listed}
              shown={film ? listed : episodes.slice(0, shown)}
              imdbId={imdbId}
              audio={language}
              progressFor={progress}
              spoilerFor={spoiler}
              onContextMenu={menu}
              rows={film || rows}
              onPlay={(src) =>
                openPlayer({
                  ...src,
                  meta: { ...src.meta, background: meta.background },
                  pageDocked: true,
                })
              }
              details={
                !film && (
                  <button
                    type="button"
                    aria-expanded={rows}
                    onClick={() => setRows((v) => !v)}
                    className="underline-offset-4 hover:text-ink hover:underline focus-visible:underline"
                  >
                    {rows ? t("Show pictures") : t("File details")}
                  </button>
                )
              }
            />
          )
        }
      >
        {kind === "local" && rows && !searching
          ? more && <div ref={end} aria-hidden className="h-px w-full" />
          : children}
        {about && <FilmFactsLine film={about} />}
      </EpisodePlace>
    </div>
  );
}

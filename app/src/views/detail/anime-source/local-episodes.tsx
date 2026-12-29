import { Check } from "lucide-react";
import { Play } from "@/components/icons/play-filled";
import { VoiceMark } from "@/components/icons/voice-icons";
import type { Meta } from "@/lib/cinemeta";
import { fileFits, fileVoices, isDownloadOf, type Voice } from "@/lib/anime-source";
import { useDownloads, type DownloadItem } from "@/lib/download/downloads-store";
import { downloadPlayerSrc } from "@/lib/download/player-src";
import { canSaveVideos } from "@/lib/download/can-save";
import { useT } from "@/lib/i18n";
import { useLocalLibrary, type LocalEntry } from "@/lib/local-library";
import { localPlayerSrc } from "@/lib/local-library/player-src";
import { localEpisodesToPlay } from "@/lib/local-library/to-play";
import type { KitsuEpisode } from "@/lib/providers/kitsu";
import { SPOILER_TEXT_CLASS, type SpoilerMask } from "@/lib/spoilers";
import { parseLanguages } from "@/lib/streams/parser/parser-language";
import { useView, type PlayEpisode, type PlayerSrc } from "@/lib/view";
import type { ReactNode } from "react";
import { DownloadRow } from "@/views/downloads/download-row";
import { fmtBytes } from "@/views/downloads/downloads-format";
import { animePlayEpisode } from "../anime-episodes/anime-season-key";
import { EpisodeDownloadButton } from "../episode-download-button";

/** The folders of a file, without the ones that are the same for everything. */
const place = (path: string) => path.split(/[\\/]/).filter(Boolean).slice(0, -1).join(" / ");
const COLUMNS =
  "grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-4 md:grid-cols-[2rem_minmax(0,1.3fr)_4rem_5rem_7rem_minmax(0,1fr)_2.75rem]";

/** The person's own files of a show: what is here, what is on its way and what is missing. */
export function LocalEpisodes({
  meta,
  episodes,
  shown,
  imdbId,
  audio,
  metaForEp,
  progressFor,
  spoilerFor,
  onContextMenu,
  onPlay,
  rows: asRows = true,
  details,
  filesOf,
  playOf = animePlayEpisode,
  anime = true,
  film = false,
}: {
  meta: Meta;
  /** Every episode of the season, for the counts. */
  episodes: KitsuEpisode[];
  /** The ones drawn so far. */
  shown: KitsuEpisode[];
  imdbId?: string | null;
  audio: Voice | null;
  /** Plays on the page instead of over it. */
  onPlay?: (src: PlayerSrc) => void;
  /** Without them only the count, the downloads and the buttons are drawn. */
  rows?: boolean;
  /** The button that shows or hides the rows. */
  details?: ReactNode;
  /** Where the files of a normal series or a film are found. */
  filesOf?: (meta: Meta, ep?: PlayEpisode) => LocalEntry[];
  playOf?: (ep: KitsuEpisode) => PlayEpisode;
  anime?: boolean;
  /** One film: `episodes` holds only itself. */
  film?: boolean;
  progressFor: (ep: KitsuEpisode) => { ratio: number; watched: boolean };
  metaForEp?: (ep: KitsuEpisode) => Meta;
  spoilerFor?: (ep: KitsuEpisode) => SpoilerMask;
  onContextMenu?: (e: React.MouseEvent, ep: KitsuEpisode) => void;
}) {
  const t = useT();
  const { openPlayer: openFull, openPicker, openSettings } = useView();
  const openPlayer = onPlay ?? openFull;
  useLocalLibrary();
  const downloads = useDownloads();
  const playEp = (ep: KitsuEpisode) => (film ? undefined : playOf(ep));
  const spokenIn = (f: LocalEntry) =>
    parseLanguages(f.filename)
      .slice(0, 2)
      .map((l) => t(l))
      .join(", ");
  const versionsOf = (ep: KitsuEpisode): LocalEntry[] => {
    const epMeta = metaForEp?.(ep) ?? meta;
    const all = filesOf
      ? filesOf(epMeta, playEp(ep))
      : localEpisodesToPlay(epMeta, playOf(ep), null, ep.imdbId ?? imdbId);
    // A file with the wanted voices first; nothing is hidden for having others.
    const fits = (f: LocalEntry) => (!audio || fileFits(f, audio) ? 0 : 1);
    return [...all].sort((a, b) => fits(a) - fits(b));
  };
  const savedOf = (ep: KitsuEpisode): DownloadItem | undefined => {
    const id = (metaForEp?.(ep) ?? meta).id;
    const want = playEp(ep);
    return downloads.find((d) => d.status === "done" && isDownloadOf(d, [id, meta.id], want));
  };
  const wanted = episodes.map((ep) => ({
    ids: [(metaForEp?.(ep) ?? meta).id, meta.id],
    play: playEp(ep),
  }));
  const moving = downloads
    .filter(
      (d) =>
        (d.status === "downloading" || d.status === "paused") &&
        wanted.some((w) => isDownloadOf(d, w.ids, w.play)),
    )
    .sort((a, b) => (a.episode ?? 0) - (b.episode ?? 0));
  const missing = episodes.filter((ep) => versionsOf(ep).length === 0 && !savedOf(ep));
  const here = episodes.length - missing.length;
  const free = missing.filter((ep) => !moving.some((d) => d.episode === ep.number));

  const seasonDownload = () => {
    const list = free.map(playOf);
    if (list[0]) openPicker(meta, list[0], { intent: "download", seasonEpisodes: list });
  };

  return (
    <div data-new="local" data-local-view className="flex flex-col gap-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 text-[13.5px] text-ink-muted">
        <p>
          {film
            ? here === 0
              ? t("This film is not on this device yet.")
              : t("On this device")
            : here === 0
              ? t("None of these episodes are on this device yet.")
              : t("{n} of {total} episodes are on this device", {
                  n: here,
                  total: episodes.length,
                })}
        </p>
        <div className="flex items-baseline gap-5">
          {!film && canSaveVideos() && free.length > 0 && (
            <button
              type="button"
              onClick={seasonDownload}
              className="font-medium text-ink underline-offset-4 hover:underline focus-visible:underline"
            >
              {here === 0
                ? t("Download this season")
                : t("Download the other {n}", { n: free.length })}
            </button>
          )}
          {details}
          <button
            type="button"
            onClick={() => openSettings("library")}
            className="underline-offset-4 hover:text-ink hover:underline focus-visible:underline"
          >
            {t("Folders")}
          </button>
        </div>
      </div>

      {asRows && moving.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label={t("Downloading")}>
          {moving.map((d) => (
            <DownloadRow key={d.id} d={d} compact />
          ))}
        </ul>
      )}

      {asRows && (
        <ul className="flex flex-col">
          {shown.map((ep) => {
            const files = versionsOf(ep);
            const saved = savedOf(ep);
            const epMeta = metaForEp?.(ep) ?? meta;
            const play = playEp(ep);
            const watched = progressFor(ep).watched;
            const title = ep.title || t("Episode {n}", { n: ep.number });
            const hidden = spoilerFor?.(ep)?.title ? SPOILER_TEXT_CLASS : "";
            const rows = [
              ...(saved
                ? [
                    {
                      key: saved.id,
                      res: saved.streamLabel?.match(/\d{3,4}p/)?.[0] ?? "",
                      size: saved.totalBytes,
                      voices: null,
                      spoken: "",
                      from: t("Downloads"),
                      run: () =>
                        openPlayer(
                          downloadPlayerSrc(epMeta, play, saved, {
                            imdbId: imdbId ?? null,
                            isAnime: anime,
                          }),
                        ),
                    },
                  ]
                : []),
              ...files.map((f) => ({
                key: f.id,
                res: f.resolution ?? "",
                size: f.size ?? null,
                voices: anime ? fileVoices(f) : null,
                spoken: anime ? "" : spokenIn(f),
                from: place(f.path),
                run: () => openPlayer(localPlayerSrc(f, anime, play)),
              })),
            ];
            if (rows.length === 0) {
              if (film || !play) return null;
              const busy = moving.some((d) => d.episode === ep.number);
              return (
                <li
                  key={ep.id}
                  data-ep={ep.number}
                  onContextMenu={(e) => onContextMenu?.(e, ep)}
                  className={`${COLUMNS} min-h-13 border-b border-edge-soft/60 py-1.5 last:border-0`}
                >
                  <span className="text-[13.5px] tabular-nums text-ink-subtle">{ep.number}</span>
                  <span className="flex min-w-0 flex-col md:contents">
                    <span className={`truncate text-[14.5px] text-ink-muted ${hidden}`}>
                      {title}
                    </span>
                    <span className="truncate text-[12.5px] text-ink-subtle md:col-span-4 md:text-[13px]">
                      {busy ? t("On its way") : t("Not on this device")}
                    </span>
                  </span>
                  <span className="flex justify-end [&_button]:!opacity-100">
                    <EpisodeDownloadButton meta={epMeta} episode={play} size={36} />
                  </span>
                </li>
              );
            }
            return rows.map((row, i) => (
              <li
                key={row.key}
                data-ep={ep.number}
                onContextMenu={(e) => onContextMenu?.(e, ep)}
                className="border-b border-edge-soft/60 last:border-0"
              >
                <button
                  type="button"
                  onClick={row.run}
                  aria-label={t("Play {name}", {
                    name: [film ? title : `${ep.number}. ${title}`, row.res]
                      .filter(Boolean)
                      .join(", "),
                  })}
                  className={`${COLUMNS} group min-h-13 w-full rounded-md py-1.5 text-start transition-colors hover:bg-elevated/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink`}
                >
                  <span className="text-[13.5px] tabular-nums text-ink-subtle">
                    {i === 0 && !film ? ep.number : ""}
                  </span>
                  <span className="flex min-w-0 flex-col md:contents">
                    <span
                      className={`truncate text-[14.5px] ${i === 0 ? `font-medium text-ink ${hidden}` : "text-ink-subtle"}`}
                    >
                      {i === 0 ? title : t("Another copy")}
                      {i === 0 && watched && (
                        <Check
                          size={14}
                          strokeWidth={2.6}
                          aria-label={t("Watched")}
                          className="ms-2 inline text-success"
                        />
                      )}
                    </span>
                    <span className="truncate text-[12.5px] text-ink-subtle md:hidden">
                      {row.voices && <VoiceMark kind={row.voices} size={14} className="me-2" />}
                      {[row.res, fmtBytes(row.size), row.spoken, row.from]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span className="hidden text-[13px] tabular-nums text-ink-muted md:block">
                      {row.res}
                    </span>
                    <span className="hidden text-[13px] tabular-nums text-ink-muted md:block">
                      {fmtBytes(row.size)}
                    </span>
                    <span className="hidden text-[13px] text-ink-muted md:block">
                      {row.voices ? <VoiceMark kind={row.voices} size={15} /> : row.spoken}
                    </span>
                    <span
                      className="hidden truncate text-[13px] text-ink-subtle md:block"
                      title={row.from}
                    >
                      {row.from}
                    </span>
                  </span>
                  <span className="flex h-9 w-9 items-center justify-center justify-self-end text-ink-subtle transition-colors group-hover:text-ink">
                    <Play size={15} fill="currentColor" />
                  </span>
                </button>
              </li>
            ));
          })}
        </ul>
      )}
    </div>
  );
}

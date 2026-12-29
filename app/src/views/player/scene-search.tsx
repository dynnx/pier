import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { ProviderLogo } from "@/components/ai-provider-logo";
import { Dropdown } from "@/components/dropdown";
import { Search } from "@/components/icons/search-icon";
import { fmtTime } from "@/components/player/transport/transport-utils";
import { aiIsGroq, aiKey, modelLabelFor, providerForModel } from "@/lib/ai-models";
import { aiFindScenes, sceneModel } from "@/lib/ai-scene-search";
import { AiSearchError } from "@/lib/ai-search";
import { useT } from "@/lib/i18n";
import { isMovieWatchedLocal } from "@/lib/movie-watched";
import type { PlayerBridge, TrackInfo } from "@/lib/player/bridge";
import {
  clearSceneJump,
  episodeIsOpen,
  sceneJumpWaits,
  setSceneJump,
  showNames,
  takeSceneJump,
  wasReached,
} from "@/lib/player/scene-search-state";
import { useSettings } from "@/lib/settings";
import { searchEpisodes } from "@/lib/subtitles/scene-episodes";
import {
  matchRanges,
  searchScenes,
  type SceneHit,
  type SceneIndex,
} from "@/lib/subtitles/scene-search";
import { neighbourEpisode, sceneTracks } from "@/lib/subtitles/scene-tracks";
import { subtitleTrackLanguageLabel, subtitleTrackTitle } from "@/lib/subtitles/track-label";
import type { PlayEpisode, PlayerSrc } from "@/lib/view";
import { useReached } from "./hooks/use-reached";
import { useEpisodeScenes, useSceneText } from "./hooks/use-scene-sources";
import { useSubtitleSpeed } from "./hooks/use-subtitle-timing";

/** A little before the line, so its first word is heard. */
const LEAD_SEC = 0.5;

export type SceneSearchProps = {
  open: boolean;
  onClose: () => void;
  bridge: PlayerBridge | null;
  src: PlayerSrc;
  imdbId: string | null;
  tracks: readonly TrackInfo[];
  subDelaySec: number;
  /** The video plays from where it was meant to start. */
  ready: boolean;
  /** Where it is about to go on, or asks to. */
  resumeSec: number | null;
  acknowledgeResume: (action: "resume" | "start-over") => void;
  seekTo: (sec: number, precision?: "keyframes" | "exact") => void;
  /** Left out where only this video may play, as in a room. */
  goToEpisode?: (episode: PlayEpisode) => void;
  watchedFor: (episode: PlayEpisode) => boolean;
  child: boolean;
};

type Row = {
  key: string;
  sec: number;
  text: string;
  covered: boolean;
  episode?: { season: number; episode: number };
};
type Group = { key: string; title: string | null; rows: Row[] };
type Asked =
  | { state: "loading" }
  | { state: "done"; hits: SceneHit[] }
  | { state: "failed"; message: string };
/** An answer belongs to its question and to the subtitles it was asked about. */
type AskedAbout = Asked & { query: string; index: SceneIndex };

/** Always there while a video plays: it keeps what was seen, and finishes a jump to an episode. */
export function SceneSearch(props: SceneSearchProps) {
  const { open, src, ready, resumeSec, acknowledgeResume, seekTo } = props;
  const season = src.episode?.season;
  const episode = src.episode?.episode;
  const metaId = src.meta.id;
  const scope = JSON.stringify([metaId, season, episode]);
  const reached = useReached({
    scope,
    metaId,
    season,
    episode,
    ready,
    resumeSec,
    live: open,
  });

  const act = useRef({ acknowledgeResume, seekTo });
  act.current = { acknowledgeResume, seekTo };
  const shows = JSON.stringify(showNames(metaId, props.imdbId ?? src.imdbId, src.meta.name));
  // Asked for before this video came, it was meant for the episode that follows the click.
  const arrivedAt = useRef<string | null>(null);
  useEffect(() => {
    const playing = { shows: JSON.parse(shows) as string[], season, episode };
    if (!sceneJumpWaits(playing)) {
      // Something else was opened after all.
      if (arrivedAt.current !== scope) clearSceneJump();
      arrivedAt.current = scope;
      return;
    }
    arrivedAt.current = scope;
    if (!ready) {
      // A scene was asked for, so the question where to go on needs no answer.
      if (resumeSec !== null) act.current.acknowledgeResume("start-over");
      return;
    }
    const sec = takeSceneJump(playing);
    if (sec !== null) act.current.seekTo(sec, "exact");
  }, [scope, shows, season, episode, ready, resumeSec]);

  return open ? <ScenePanel key={scope} {...props} reached={reached} /> : null;
}

function ScenePanel({
  onClose,
  bridge,
  src,
  imdbId,
  tracks,
  subDelaySec,
  seekTo,
  goToEpisode,
  watchedFor,
  child,
  reached,
}: SceneSearchProps & { reached: ReturnType<typeof useReached> }) {
  const t = useT();
  const { settings } = useSettings();
  const [query, setQuery] = useState("");
  const [chosenId, setChosenId] = useState<string | null>(null);
  /** Null: nobody moved yet. The first line is ready then, but never the AI. */
  const [active, setActive] = useState<number | null>(null);
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set());
  const [asked, setAsked] = useState<AskedAbout | null>(null);
  const asking = useRef<AbortController | null>(null);
  useEffect(() => () => asking.current?.abort(), []);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const words = useDeferredValue(query.trim());

  const preferred =
    settings.preferredSubLangs.length > 0
      ? settings.preferredSubLangs
      : settings.preferredLanguages;
  const { text, track, again } = useSceneText({
    open: true,
    bridge,
    src,
    tracks,
    preferred,
    chosenId,
  });
  const speed = useSubtitleSpeed(!!track?.selected, bridge);
  const episodes = useEpisodeScenes(!!goToEpisode, src);
  const index = text.state === "ready" ? text.index : null;

  const found = useMemo(() => (index ? searchScenes(index, words) : null), [index, words]);
  const elsewhere = useMemo(() => searchEpisodes(episodes, words), [episodes, words]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    input.current?.focus({ preventScroll: true });
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key !== "Escape" ||
        document.querySelector(
          '[data-harbor-context-layer][data-menu-phase="open"], [data-dropdown-menu]',
        )
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const seenAll = src.episode
    ? watchedFor(src.episode)
    : isMovieWatchedLocal(src.meta.id, [imdbId]);
  const groups: Group[] = [];
  const add = (key: string, title: string | null, rows: Row[]) => {
    if (rows.length > 0) groups.push({ key, title, rows });
  };
  // The delay and speed are those of the subtitles on screen. Others run as they are written.
  const shownAt = (sec: number) => Math.max(0, track?.selected ? sec * speed + subDelaySec : sec);
  const here = (hits: SceneHit[], from: string): Row[] =>
    hits.map((hit) => {
      const sec = shownAt(hit.start);
      const key = `${from}|${hit.start}|${hit.text}`;
      return {
        key,
        sec,
        text: hit.text,
        covered:
          !seenAll &&
          !(wasReached(reached, sec) && wasReached(reached, shownAt(hit.last))) &&
          !shown.has(key),
      };
    });

  const answer = asked && asked.query === query.trim() && asked.index === index ? asked : null;
  if (answer?.state === "done") add("ai", t("Found by AI"), here(answer.hits, `ai|${track?.id}`));
  if (found) {
    const rows = here(found.hits, `here|${track?.id}`);
    // A line that was uncovered stays where it was.
    const later = (row: Row) => row.covered || shown.has(row.key);
    add(
      "seen",
      found.loose ? t("Closest lines") : null,
      rows.filter((row) => !later(row)),
    );
    add(
      "later",
      t("Still to come"),
      rows.filter(later).sort((a, b) => a.sec - b.sec),
    );
  }
  for (const { season, episode, hits } of elsewhere) {
    const target = src.episode && neighbourEpisode(src.episode, season, episode);
    if (!target) continue;
    const open = episodeIsOpen({ season, episode }, src.episode!, watchedFor(target));
    add(
      `${season}|${episode}`,
      t("Season {s}, episode {e}", { s: season, e: episode }),
      hits.map((hit) => {
        const key = `${season}|${episode}|${hit.start}|${hit.text}`;
        return {
          key,
          sec: hit.start,
          text: hit.text,
          covered: !open && !shown.has(key),
          episode: { season, episode },
        };
      }),
    );
  }

  const rows = groups.flatMap((group) => group.rows);
  const key = child ? "" : aiKey(settings).trim();
  const model = sceneModel(settings.aiSearchModel);
  const canAsk = !!key && !!index && words !== "" && (!answer || answer.state === "failed");
  const count = rows.length + (canAsk ? 1 : 0);
  const at = active === null ? (rows.length > 0 ? 0 : -1) : Math.min(active, count - 1);
  const optionId = (i: number) => `${listId}-${i}`;

  const reveal = (some: Row[]) => setShown((old) => new Set([...old, ...some.map((r) => r.key)]));
  const go = (row: Row) => {
    if (row.covered) {
      reveal([row]);
      return;
    }
    const sec = Math.max(0, row.sec - LEAD_SEC);
    if (!row.episode) {
      seekTo(sec, "exact");
      return;
    }
    const { season, episode } = row.episode;
    const target = neighbourEpisode(src.episode!, season, episode);
    if (!target) return;
    const shows = showNames(src.meta.id, imdbId ?? src.imdbId, src.meta.name);
    setSceneJump({ shows, season, episode, sec });
    onClose();
    goToEpisode?.(target);
  };
  const ask = async () => {
    const question = query.trim();
    if (!index || !question) return;
    asking.current?.abort();
    const control = new AbortController();
    asking.current = control;
    setAsked({ query: question, index, state: "loading" });
    let next: Asked;
    try {
      const hits = await aiFindScenes(
        key,
        settings.aiSearchModel,
        aiIsGroq(settings),
        index.cues,
        question,
        control.signal,
      );
      next = { state: "done", hits };
    } catch (error) {
      const message =
        error instanceof AiSearchError ? t(error.messageKey, error.values) : t("AI search failed.");
      next = { state: "failed", message };
    }
    // A newer question is on its way, or nobody is here any more.
    if (control.signal.aborted) return;
    setAsked({ ...next, query: question, index });
    setActive(null);
  };
  const run = (i: number) => {
    if (i < rows.length) go(rows[i]);
    else if (canAsk) void ask();
  };

  const move = (to: number) => {
    if (count === 0) return;
    const next = (to + count) % count;
    setActive(next);
    document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowUp") move(at <= 0 ? count - 1 : at - 1);
    else if (e.key === "Enter" && at >= 0) run(at);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") input.current?.select();
    else return;
    e.preventDefault();
  };

  const choices = sceneTracks(tracks);
  const languages = choices.map(subtitleTrackLanguageLabel);
  const covered = rows.filter((row) => row.covered);
  const nothing = words !== "" && rows.length === 0 && text.state === "ready";
  let i = -1;

  return (
    <div className="pointer-events-none absolute inset-0 z-[70]">
      <aside
        data-player-scene-search
        role="dialog"
        aria-label={t("Find a scene")}
        className="pointer-events-auto absolute end-0 top-0 flex h-full w-full max-w-[480px] flex-col overflow-hidden border-s border-edge-soft/70 bg-surface/85 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.85)] backdrop-blur-2xl duration-300 animate-in slide-in-from-right"
      >
        <header className="flex items-center justify-between gap-3 px-6 pb-4 pt-7">
          <h2 className="min-w-0 font-display text-[23px] font-semibold leading-tight text-ink">
            {t("Find a scene")}
          </h2>
          <button
            type="button"
            aria-label={t("Close")}
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-elevated text-ink-muted transition-colors hover:bg-raised hover:text-ink"
          >
            <X size={18} strokeWidth={2.2} />
          </button>
        </header>

        <div className="px-6 pb-3">
          <div className="flex items-center gap-2.5 rounded-2xl bg-elevated px-3.5 ring-1 ring-edge-soft transition-shadow focus-within:ring-ink/40">
            <Search size={16} className="shrink-0 text-ink-subtle" />
            <input
              ref={input}
              value={query}
              maxLength={200}
              spellCheck={false}
              autoComplete="off"
              dir="auto"
              role="combobox"
              aria-expanded={count > 0}
              aria-controls={listId}
              aria-activedescendant={at >= 0 ? optionId(at) : undefined}
              aria-label={t("What do they say?")}
              placeholder={t("What do they say?")}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(null);
                list.current?.scrollTo?.({ top: 0 });
              }}
              onKeyDown={onKeyDown}
              className="h-11 min-w-0 flex-1 bg-transparent text-[14.5px] text-ink outline-none placeholder:text-ink-subtle focus-visible:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  input.current?.focus();
                }}
                aria-label={t("Clear search")}
                className="shrink-0 text-ink-subtle transition-colors hover:text-ink"
              >
                <X size={15} />
              </button>
            )}
          </div>
          {choices.length > 1 && (
            <Dropdown
              size="sm"
              className="mt-3"
              ariaLabel={t("Subtitles to search")}
              value={track?.id ?? ""}
              onChange={(id) => {
                setChosenId(id);
                setActive(null);
                requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
              }}
              options={choices.map((one) => {
                const language = subtitleTrackLanguageLabel(one);
                const title = subtitleTrackTitle(one);
                return {
                  value: one.id,
                  // The title only where it tells two of one language apart.
                  label:
                    title &&
                    title !== language &&
                    languages.filter((l) => l === language).length > 1
                      ? `${language} · ${title}`
                      : language,
                };
              })}
            />
          )}
        </div>

        <div
          ref={list}
          className="min-h-0 flex-1 overflow-y-auto border-t border-edge-soft/50 px-3 pb-6 pt-2"
        >
          {text.state === "loading" && (
            <p
              role="status"
              className="flex items-center gap-2.5 px-3 py-4 text-[13.5px] text-ink-muted"
            >
              <Loader2 size={16} className="animate-spin motion-reduce:animate-none" />
              {t("Reading subtitles...")}
            </p>
          )}
          {text.state === "failed" && (
            <div role="alert" className="px-3 py-4 text-[14px] leading-relaxed text-ink-muted">
              <p>
                {text.reason === "none"
                  ? t(
                      "This video has no subtitles yet. Add some in the subtitle menu, then search.",
                    )
                  : text.reason === "pictures"
                    ? t(
                        "These subtitles are pictures, so their words can't be searched. Pick others in the subtitle menu.",
                      )
                    : t("Pier couldn't read these subtitles.")}
              </p>
              {text.reason === "unread" && (
                <button
                  type="button"
                  onClick={again}
                  className="mt-3 rounded-full bg-elevated px-5 py-2.5 text-[13px] font-semibold text-ink ring-1 ring-edge-soft transition-colors hover:bg-raised"
                >
                  {t("Try again")}
                </button>
              )}
            </div>
          )}
          {text.state === "ready" && words === "" && (
            <p className="px-3 py-4 text-[14px] leading-relaxed text-ink-muted">
              {t("Type words you remember. The spelling doesn't have to be right.")}
            </p>
          )}

          <div id={listId} role="listbox" aria-label={t("Find a scene")}>
            {groups.map((group) => (
              <div key={group.key} role="group" aria-label={group.title ?? undefined}>
                {group.title && (
                  <div className="flex items-baseline justify-between gap-3 px-3 pb-1 pt-4">
                    <h3 className="text-[13px] font-semibold text-ink">{group.title}</h3>
                    {group.rows.some((row) => row.covered) && (
                      <button
                        type="button"
                        onClick={() => {
                          reveal(group.rows);
                          input.current?.focus();
                        }}
                        className="text-[12.5px] text-ink-muted transition-colors hover:text-ink"
                      >
                        {t("Show all")}
                      </button>
                    )}
                  </div>
                )}
                {group.rows.map((row) => {
                  i += 1;
                  const own = i;
                  return (
                    <SceneRow
                      key={row.key}
                      id={optionId(own)}
                      row={row}
                      query={group.key === "ai" ? "" : words}
                      active={own === at}
                      onPoint={() => setActive(own)}
                      onPick={() => go(row)}
                    />
                  );
                })}
              </div>
            ))}
            {canAsk && (
              <div
                id={optionId(rows.length)}
                role="option"
                aria-selected={at === rows.length}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(rows.length)}
                onClick={() => void ask()}
                className={`mt-3 cursor-pointer rounded-xl px-3 py-3 transition-colors ${
                  at === rows.length ? "bg-raised/70" : ""
                }`}
              >
                <span className="flex items-center gap-2.5 text-[14px] font-medium text-ink">
                  <ProviderLogo provider={providerForModel(model)} size={16} round />
                  {t("Look for what happens, not the words")}
                </span>
                <span className="mt-1 block text-[12.5px] leading-relaxed text-ink-subtle">
                  {t("Sends the subtitles of this video to {name} with your key.", {
                    name: modelLabelFor(model),
                  })}
                </span>
              </div>
            )}
          </div>

          {answer?.state === "loading" && (
            <p
              role="status"
              className="flex items-center gap-2.5 px-3 py-4 text-[13.5px] text-ink-muted"
            >
              <Loader2 size={16} className="animate-spin motion-reduce:animate-none" />
              {t("Reading the whole story...")}
            </p>
          )}
          {answer?.state === "failed" && (
            <p role="alert" className="px-3 py-4 text-[13.5px] leading-relaxed text-ink-muted">
              {answer.message}
            </p>
          )}
          {answer?.state === "done" && answer.hits.length === 0 && (
            <p role="status" className="px-3 py-4 text-[13.5px] leading-relaxed text-ink-muted">
              {t("The AI found no such moment.")}
            </p>
          )}
          {nothing && (
            <p role="status" className="px-3 py-4 text-[14px] leading-relaxed text-ink-muted">
              {t("Nobody says that here. Try other words.")}
              {!key && !child && (
                <span className="mt-1 block text-[12.5px] text-ink-subtle">
                  {t(
                    "Pier searches what is said. To describe what happens, add an AI key in Settings, AI search.",
                  )}
                </span>
              )}
            </p>
          )}
          <span role="status" className="sr-only">
            {words && rows.length > 0
              ? t("Found: {n}. Covered: {hidden}.", { n: rows.length, hidden: covered.length })
              : ""}
          </span>
        </div>
      </aside>
    </div>
  );
}

function SceneRow({
  id,
  row,
  query,
  active,
  onPoint,
  onPick,
}: {
  id: string;
  row: Row;
  query: string;
  active: boolean;
  onPoint: () => void;
  onPick: () => void;
}) {
  const t = useT();
  const time = fmtTime(row.sec);
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      aria-label={
        row.covered ? t("A line at {time}, covered. Choose it to read it.", { time }) : undefined
      }
      // The search field keeps the keyboard.
      onMouseDown={(e) => e.preventDefault()}
      onMouseMove={active ? undefined : onPoint}
      onClick={onPick}
      className={`flex cursor-pointer items-baseline gap-4 rounded-xl px-3 py-2.5 transition-colors ${
        active ? "bg-raised/70" : ""
      }`}
    >
      <span className="w-[54px] shrink-0 text-[13px] tabular-nums text-ink-subtle">{time}</span>
      {row.covered ? (
        <span className="flex min-w-0 flex-1 items-center gap-3">
          <span aria-hidden className="h-3 w-[58%] rounded-full bg-ink/12" />
          <span className="ms-auto shrink-0 text-[12.5px] text-ink-muted">{t("Show")}</span>
        </span>
      ) : (
        <span
          dir="auto"
          className="min-w-0 flex-1 whitespace-pre-line text-[14.5px] leading-relaxed text-ink-muted [overflow-wrap:anywhere]"
        >
          <Marked text={row.text} query={query} />
        </span>
      )}
    </div>
  );
}

function Marked({ text, query }: { text: string; query: string }) {
  const ranges = useMemo(() => matchRanges(text, query), [text, query]);
  const out: React.ReactNode[] = [];
  let from = 0;
  for (const [start, end] of ranges) {
    out.push(
      text.slice(from, start),
      <span key={start} className="font-semibold text-ink">
        {text.slice(start, end)}
      </span>,
    );
    from = end;
  }
  return <>{[...out, text.slice(from)]}</>;
}

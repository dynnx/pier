import { kindsOff, sectionOf } from "@/lib/streams/source-kinds";
import { fitOf, languageFirst } from "@/lib/my-languages/choose";
import { spokenIn } from "@/lib/my-languages/spoken";
import { useWish } from "@/lib/my-languages/use-wish";
import { originOf, type Said } from "@/lib/streams/source-origin";
import { X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  asStream,
  fileFits,
  fileVoices,
  fromPick,
  hasAudio,
  isDownloadOf,
  isOwnFile,
  LIST_EVENT,
  nextToTry,
  PLAY_HERE_EVENT,
  playHere,
  providerId,
  providersOf,
  serverName,
  setPlayerSlot,
  streamMark,
  keepSource,
  swapSource,
  useChoicesSlot,
  useKnownStreams,
  useNowPlaying,
  usePlayerShape,
  useSameMeta,
  type AudioKind,
  type Voice,
  type ServerPick,
  type PlayHere,
  type SourceKind,
} from "@/lib/anime-source";
import { VoiceMark } from "@/components/icons/voice-icons";
import { takePlay } from "@/lib/player/watch-place";
import { useFilmFullscreen } from "@/lib/window-fullscreen-loan";
import { useOnSomebodyElse, useStillMine } from "@/lib/child-open";
import { pushBackHandler } from "@/lib/back-intercept";
import { useBackSteps } from "@/lib/multiview/use-back-steps";
import type { Meta } from "@/lib/cinemeta";
import { useDebridClients } from "@/lib/debrid/registry";
import { useDownloads } from "@/lib/download/downloads-store";
import { downloadPlayerSrc } from "@/lib/download/player-src";
import { useT } from "@/lib/i18n";
import type { LocalEntry } from "@/lib/local-library";
import { localPlayerSrc } from "@/lib/local-library/player-src";
import type { KitsuEpisode } from "@/lib/providers/kitsu";
import { NOT_FOUND, streamReason, type SourceReason } from "@/lib/source-reason";
import { parseLanguages } from "@/lib/streams/parser/parser-language";
import { streamVoices, voicesOf, type Voices } from "@/lib/stream-voices";
import type { ScoredStream } from "@/lib/streams/types";
import { useView, ViewOverride, type PlayEpisode, type PlayerSrc } from "@/lib/view";
import { useSettings } from "@/lib/settings";
import { PlayPicker, type PickerState } from "@/views/play-picker";
import { animePlayEpisode } from "../anime-episodes/anime-season-key";
import { EpisodeNumbers } from "./episode-numbers";
import { SPOILER_TEXT_CLASS, type SpoilerMask } from "@/lib/spoilers";
import { fmtBytes } from "@/views/downloads/downloads-format";
import { EpisodeSideWait } from "../episode-grid-skeleton";
import { EpisodeSideList } from "./episode-side-list";
import { PlayCover } from "./play-cover";
import { stageStyle } from "./stage-style";
import { NothingHere, type Nothing } from "./nothing-here";
import { nextStream, otherVoice } from "@/lib/voice-choice";
import {
  listPlace,
  LookSwitch,
  PlaceSwitch,
  ServerMenu,
  ToolButton,
  useEpisodeLook,
} from "./tool-line";

export type RealKind = Exclude<SourceKind, "all">;
type Ask = {
  meta: Meta;
  /** None for a film. */
  episode?: PlayEpisode;
  resume: boolean;
  n: number;
  from: RealKind | "any";
  missed: RealKind[];
  attempt?: number;
  startAtMs?: number;
  /** Nothing was found before, so it is asked again without a player in the way. */
  quiet?: boolean;
  /** What played before had the whole screen, so this has it too. */
  large?: boolean;
  continuation?: PlayHere["continuation"];
};
type Again = Pick<PlayHere, "attempt" | "startAtMs" | "continuation">;

const PLACE: Record<RealKind, string> = {
  local: "Local library",
  torrents: "Torrent streaming",
  online: "Online streaming",
};

const OTHER = "-";

/** Whether the page only learned another name for the season an episode was started from. */
export function sameSeason(
  old: string,
  now: string,
  playing: unknown,
  episodes: { id: unknown }[],
): boolean {
  if (old === now || old === "") return true;
  return playing != null && episodes.some((ep) => ep.id === playing);
}

const kindOf = (s: ScoredStream) => streamVoices(s, true)?.kind ?? null;

const sameEpisode = (a?: Partial<PlayEpisode> | null, b?: Partial<PlayEpisode> | null) =>
  a?.season === b?.season && a?.episode === b?.episode;

/**
 * The episodes of a page, or its film. Pressing one finds the best source for it by itself and plays it
 * over everything; the page under it stays as it was. Whoever chose so in Settings has an episode
 * right here instead, with the others beside it. The search and the player are the ones the rest of
 * Pier uses, with what was chosen on this page.
 */
export function EpisodePlace({
  kind,
  order,
  season,
  meta,
  episodes,
  first,
  audio,
  pick,
  onPick,
  voices,
  onVoice,
  onHeard,
  filesOf,
  progressFor,
  spoilerFor,
  waiting,
  onContextMenu,
  metaForEp,
  playOf = animePlayEpisode,
  anime = true,
  film = false,
  imdbId,
  line,
  head,
  listOnly = false,
  children,
}: {
  kind: SourceKind;
  /** The kinds that are switched on, in the order they are tried. */
  order: RealKind[];
  /** Which season the episodes are of. */
  season: string;
  meta: Meta;
  episodes: KitsuEpisode[];
  /** The one that comes next: its streams say which servers there are. */
  first?: KitsuEpisode;
  /** null while nobody chose: then nothing is preferred. */
  audio: Voice | null;
  /** Who was chosen to play from, for this kind; null is everybody in turn. */
  pick: ServerPick | null;
  onPick: (pick: ServerPick | null) => void;
  /** Sub or Dub, or the spoken languages. */
  voices?: ReactNode | ((playing: { voices: Voices | null } | null) => ReactNode);
  /** Sub or Dub was chosen here, because the other is not there. */
  onVoice?: (voice: AudioKind) => void;
  /** What is heard while nobody chose anything. */
  onHeard?: (voice: AudioKind) => void;
  filesOf: (meta: Meta, ep?: PlayEpisode) => LocalEntry[];
  progressFor: (ep: KitsuEpisode) => { ratio: number; watched: boolean };
  spoilerFor?: (ep: KitsuEpisode) => SpoilerMask;
  /** How many episodes are still on their way; the ones before them are not shown any more. */
  waiting?: number;
  onContextMenu?: (e: React.MouseEvent, ep: KitsuEpisode) => void;
  metaForEp?: (ep: KitsuEpisode) => Meta;
  /** How the rest of the page plays an episode, so both find the same. */
  playOf?: (ep: KitsuEpisode) => PlayEpisode;
  /** Sub and Dub are words for anime only. */
  anime?: boolean;
  /** One film and no list. */
  film?: boolean;
  imdbId?: string | null;
  /** A film's choice of source, above its tools. */
  line?: ReactNode;
  /** A line above the episodes. */
  head?: ReactNode;
  /** What is shown is not the season, as the results of a search: then never as numbers. */
  listOnly?: boolean;
  /** Today's list of episodes. Its "play" is caught here. */
  children?: ReactNode;
}) {
  const t = useT();
  const view = useView();
  const { settings, update } = useSettings();
  const off = useMemo(() => kindsOff(settings), [settings]);
  const { player, exitPlayer, openPlayer } = view;
  const boxes = !film && !!view.episodesInPage;
  // It plays over this page, which is as it was when it comes back.
  const away = boxes && !!player?.pipDocked;
  const here = player && player.pageDocked !== undefined && !away ? player : null;
  const [ask, setAsk] = useState<Ask | null>(null);
  /** `over`: it was opened from what plays, so it keeps the whole screen. */
  const [list, setList] = useState<{ meta: Meta; episode?: PlayEpisode; over?: boolean } | null>(
    null,
  );
  const [look, setLook] = useEpisodeLook();
  const [asked, setAsked] = useState<{ of: string; state: PickerState } | null>(null);
  const [missed, setMissed] = useState<RealKind[]>([]);
  const [begun, setBegun] = useState<{
    meta: Meta;
    season?: number;
    episode?: number;
    /** The season it was started from, or OTHER when it was none that was on the page. */
    of: string;
  } | null>(null);
  /** What was asked for last and could not be played, until something else is done. */
  const [gone, setGone] = useState<{ ask: Omit<Ask, "n" | "from">; why: Nothing } | null>(null);
  const nobody = useRef<SourceReason | null>(null);
  const foundNone = useRef((_: PlayEpisode | undefined): boolean => false);
  const quiet = !here && !!ask?.quiet;
  const open = (!!ask && !quiet) || !!here;
  /** The video has its place in the page; while it has the whole screen, that place waits for it. */
  const boxed = boxes && open;
  const large = here ? here.pageDocked === false : !!ask?.large;
  // Going back while it is still looked for in the page ends the search, not the page.
  useBackSteps(boxed && !large && !here, () => {
    setAsk(null);
    return true;
  });
  const stage = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const shape = usePlayerShape();
  const ownFile = useRef(false);

  // A search belongs to the one who started it.
  useOnSomebodyElse(() => {
    setAsk(null);
    setList(null);
    setGone(null);
  });
  // Once the player is here the search is over.
  const herePlays = !!here;
  useEffect(() => {
    if (herePlays) setAsk(null);
    if (herePlays) setGone(null);
  }, [herePlays]);
  useEffect(() => setGone(null), [kind, season]);
  useEffect(() => {
    if (!boxed) return;
    setPlayerSlot(stage.current);
    return () => setPlayerSlot(null);
  }, [boxed]);
  // On a full page the picture above makes room, so the video is the top of the page.
  const show = () => {
    if (!boxes) return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const page = top.current?.closest(".studio-title-page main");
        if (page) page.scrollTo(0, 0);
        else top.current?.scrollIntoView({ block: "start" });
      }),
    );
  };
  const wasLarge = boxes && here?.pageDocked === false;

  // The list lies over the page, so going back is for the list first.
  useEffect(() => {
    if (!list) return;
    return pushBackHandler(() => {
      setList(null);
      return true;
    });
  }, [list]);

  // The next episode of what plays belongs to its season, whichever one is looked at meanwhile.
  const seasonOf = useRef((_: Meta, __: PlayEpisode | undefined, ___: typeof begun) => season);
  seasonOf.current = (m, episode, old) => {
    if (film) return season;
    const listed = episodes.some(
      (ep) => sameEpisode(playOf(ep), episode) && (metaForEp?.(ep) ?? meta).id === m.id,
    );
    if (listed) return season;
    if (old?.meta.id === m.id) return old.of;
    return m.id === meta.id ? season : OTHER;
  };
  // Only the name of the season became known later: it is still the same one.
  const begunId = useRef<unknown>(null);
  useEffect(() => {
    if (!begun || begun.of === season) return;
    if (sameSeason(begun.of, season, begunId.current, episodes)) setBegun({ ...begun, of: season });
  }, [begun, season, episodes]);
  const begin = useCallback(
    (m: Meta, episode?: PlayEpisode) =>
      setBegun((old) => ({
        meta: m,
        season: episode?.season,
        episode: episode?.episode,
        of: seasonOf.current(m, episode, old),
      })),
    [],
  );
  const saves = useDownloads();
  const savedRef = useRef(saves);
  savedRef.current = saves;
  const start = useCallback(
    (
      m: Meta,
      episode: PlayEpisode | undefined,
      resume: boolean,
      tried: RealKind[],
      wanted: SourceKind,
      again: Again & { large?: boolean } = {},
    ) => {
      // On "All" the order decides; elsewhere the chosen kind goes first.
      // One that streams was chosen by name, so a file does not go before it.
      const line = (
        wanted === "all" ? order : [wanted, ...order.filter((k) => k !== wanted)]
      ).filter(
        (k) =>
          !tried.includes(k) && !(k === "local" && wanted === "all" && pick && order.length > 1),
      );
      const next = line[0];
      const files = next === "local" ? filesOf(m, episode) : [];
      const file = audio
        ? (files.find((f) => fileFits(f, audio)) ?? (wanted === "local" ? files[0] : undefined))
        : files[0];
      const saved =
        next === "local" && !file && (files.length === 0 || wanted === "local")
          ? savedRef.current.find(
              (d) => d.status === "done" && isDownloadOf(d, [m.id, meta.id], episode),
            )
          : undefined;
      if (next === "local" && !file && !saved && line.length > 1) {
        start(m, episode, resume, [...tried, "local"], wanted, again);
        return;
      }
      setMissed(wanted === "all" ? [] : tried);
      setGone(null);
      begunId.current = null;
      begin(m, episode);
      if (file || saved) {
        setAsk(null);
        const src = file
          ? localPlayerSrc(file, anime, episode)
          : downloadPlayerSrc(m, episode, saved!, { imdbId, isAnime: anime });
        openPlayer({
          ...src,
          meta: { ...src.meta, background: m.background },
          episode: episode && { ...src.episode, ...episode },
          ...(again.startAtMs != null && { startPositionMs: again.startAtMs, startAsked: true }),
          pageDocked: !again.large,
        });
        return;
      }
      const asked = { meta: m, episode, resume, missed: tried, ...again };
      const why: Nothing | null =
        next === "local"
          ? {
              words: film
                ? "This film is not on this device yet."
                : "None of these episodes are on this device yet.",
              fix: "folders",
              again: false,
            }
          : nobody.current
            ? { ...nobody.current, again: false }
            : null;
      if (why) {
        setAsk(null);
        setGone({ ask: asked, why });
        return;
      }
      // Torrents and online are asked at once on "All", as Pier always does.
      const both = wanted === "all" && order.includes("torrents") && order.includes("online");
      setAsk((old) => ({
        meta: m,
        episode,
        resume,
        n: (old?.n ?? 0) + 1,
        from: both ? "any" : (next ?? "any"),
        missed: tried,
        quiet: foundNone.current(episode),
        ...again,
      }));
    },
    [order, filesOf, audio, openPlayer, pick, begin, anime, imdbId, meta.id],
  );
  const play = useCallback(
    (
      m: Meta,
      episode: PlayEpisode | undefined,
      resume = false,
      wanted: SourceKind = kind,
      again: Again = {},
    ) => {
      if (herePlays) exitPlayer();
      // A file that would not play is not opened over and over.
      const tried: RealKind[] =
        again.attempt && ownFile.current && order.length > 1 ? ["local"] : [];
      start(m, episode, resume, tried, wanted, { ...again, ...(wasLarge && { large: true }) });
      show();
    },
    [herePlays, exitPlayer, start, kind, order, wasLarge, boxes],
  );
  // A file or a home server's copy that the list opens by itself plays in the same way.
  const stillMine = useStillMine();
  const openHere = useCallback(
    (src: PlayerSrc) => {
      if (!stillMine()) return;
      if (src.isLive) return openPlayer(src);
      if (herePlays) exitPlayer();
      setAsk(null);
      begin(src.meta, src.episode as PlayEpisode | undefined);
      openPlayer({ ...src, pageDocked: !wasLarge });
      show();
    },
    [openPlayer, begin, herePlays, exitPlayer, stillMine, wasLarge, boxes],
  );
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<PlayHere>).detail;
      if (d.src) openHere(d.src);
      else if (d.autoPlay === false) {
        // Nothing starts by itself for this person: the list, to choose another one.
        exitPlayer();
        setList({ meta: d.meta, episode: d.episode, over: herePlays && !(boxes && !wasLarge) });
      } else
        play(d.meta, d.episode, d.resume, undefined, {
          attempt: d.attempt,
          startAtMs: d.startAtMs,
          continuation: d.continuation,
        });
    };
    window.addEventListener(PLAY_HERE_EVENT, on);
    return () => window.removeEventListener(PLAY_HERE_EVENT, on);
  }, [play, exitPlayer, openHere, herePlays, boxes, wasLarge]);

  // Play was pressed somewhere else, as on Continue Watching: it starts here, once.
  const asksToPlay = view.pagePlay;
  useEffect(() => {
    if (!asksToPlay || !takePlay(asksToPlay.n)) return;
    playHere(asksToPlay);
  }, [asksToPlay]);

  const openPicker = useCallback<typeof view.openPicker>(
    (m, episode, opts) => {
      // An episode's card can answer late, when somebody else is here.
      if (!stillMine()) return;
      if (opts?.intent === "download" || (!episode && !film)) view.openPicker(m, episode, opts);
      // Nothing starts by itself for this person: the list, to choose from.
      else if (!anime && opts?.autoPlay === false) setList({ meta: m, episode });
      else play(m, episode, !!opts?.resume);
    },
    [view.openPicker, play, anime, film, stillMine],
  );
  const caught = useMemo(
    () => (anime ? { openPicker } : { openPicker, openPlayer: openHere }),
    [anime, openPicker, openHere],
  );

  const current = film ? undefined : (ask?.episode ?? here?.episode);
  const elsewhere = open && begun && begun.of !== season;
  const chosen = elsewhere
    ? undefined
    : episodes.find((ep) => current && sameEpisode(playOf(ep), current));
  if (chosen) begunId.current = chosen.id;
  const firstWork = useSameMeta(first ? (metaForEp?.(first) ?? meta) : meta);
  const probe = useMemo(() => (first ? playOf(first) : undefined), [first]);
  // The page can learn another id for its show while an episode plays (AniList first, Kitsu once
  // it answers). What was found is kept under the one it was asked with, so that one stays.
  const askedWith = begun && (current || film) && sameEpisode(begun, current) ? begun.meta : null;
  const work = open
    ? (askedWith ?? (chosen ? (metaForEp?.(chosen) ?? meta) : (ask?.meta ?? firstWork)))
    : firstWork;
  const ofPage = useKnownStreams(work, current ?? probe);
  // A file of one's own plays under its own name; its list of sources was asked for with that.
  const ofPlayer = useKnownStreams(here?.meta ?? work, here ? here.episode : (current ?? probe));
  const known = here && ofPage.length === 0 ? ofPlayer : ofPage;
  const ofKind = useMemo(
    () => (kind === "all" ? known : known.filter((s) => sectionOf(s, off, kind) === kind)),
    [known, kind, off],
  );
  // Over a file from this device the list has every source, so every server of them is there too.
  const fromFile = !!here && kind === "local";
  const providers = useMemo(
    () => providersOf(fromFile ? known : ofKind),
    [fromFile, known, ofKind],
  );
  const now = useNowPlaying();
  const nowIs: RealKind | null =
    !here || !now
      ? null
      : isOwnFile(here, now)
        ? "local"
        : sectionOf(now as ScoredStream, off, kind);
  const nowOrigin = nowIs && nowIs !== "local" ? originOf(now as Said) : null;
  ownFile.current = nowIs === "local";
  const nowFrom =
    nowIs && nowIs !== "local" ? known.find((s) => streamMark(s) === streamMark(now!)) : undefined;

  const wish = useWish(work, anime, audio === "sub" || audio === "dub" ? null : audio, !!here);
  const voice = anime && now && nowIs ? spoken(now, nowIs) : null;
  // Sub or Dub never changes by itself: asked for, or heard now. Both in one file fits either.
  const keeps: AudioKind | null = !anime
    ? null
    : audio === "sub" || audio === "dub"
      ? (audio as AudioKind)
      : here && now && voice !== "dual"
        ? (voice ?? "sub")
        : null;
  /** The voices the last choice did not have; what played went on. */
  const [lacking, setLacking] = useState<{ of: string; voice: AudioKind } | null>(null);
  useEffect(() => {
    if (!audio && keeps) onHeard?.(keeps);
  }, [audio, keeps]);

  const ofEpisode = `${work.id}:${current?.season}:${current?.episode}`;
  /** A kind that is still searched while something else plays; that goes on until this has one. */
  const [seek, setSeek] = useState<{ of: string; wanted: "torrents" | "online" } | null>(null);
  // Another kind, language or server while something plays: the same second, from there.
  const last = useRef({ kind, audio, pick });
  useEffect(() => {
    const before = last.current;
    last.current = { kind, audio, pick };
    const moved = before.kind !== kind;
    const other = !moved && before.pick !== pick;
    if (!moved && before.audio === audio && !other) return;
    setSeek(null);
    if (ask) {
      play(ask.meta, ask.episode, ask.resume, kind);
      return;
    }
    if (!here || (!current && !film) || !nowIs) return;
    // A file with both can still have to change its sound.
    const nowFits = !!keeps && voice !== "dual" && (voice ?? "sub") === keeps;
    // It is only written down in what this plays; nobody chose anything.
    if (!moved && !other && !before.audio && nowFits) return;
    setLacking(null);
    // On All a server was chosen by name, so it decides the kind, not what plays now.
    const named =
      kind === "all" && other && pick ? known.find((s) => fromPick(s, pick)) : undefined;
    const wanted = named ? sectionOf(named, off, kind) : kind === "all" ? nowIs : kind;
    // The last choice counts: a change that is still on its way does not come after it.
    keepSource(
      nowIs === "local"
        ? (filesOf(work, current).map(asStream)[0] ?? null)
        : ((nowFrom as ScoredStream | undefined) ?? null),
    );
    if (before.audio === audio && !other && wanted === nowIs) return;
    // Back to everybody: what plays is one of them already.
    if (other && !pick) return;
    // What plays is what was asked for.
    if (!moved && !other && nowFits) return;
    const lacks = (has: boolean) => {
      if (!keeps || has) return false;
      setLacking({ of: ofEpisode, voice: keeps });
      return true;
    };
    setMissed([]);
    if (wanted === "local") {
      const files = filesOf(work, current);
      const say = keeps ?? audio;
      const fit = files.find((f) => !say || fileFits(f, say));
      if (files.length > 0 && lacks(!!fit)) return;
      const file = fit ?? files[0];
      if (file) {
        swapSource(asStream(file));
        return;
      }
    }
    if (wanted === "local") setMissed(["local"]);
    if (take(known, wanted) || wanted === "local") return;
    // Not asked for yet, as after a file of one's own.
    setAsked(null);
    setSeek({ of: ofEpisode, wanted });
  }, [kind, audio, pick]);

  /** Plays the best one of `wanted` in `list`. False when it has none, and then nothing changes. */
  const take = (list: ScoredStream[], wanted: RealKind, from = pick): boolean => {
    const of = list.filter((s) =>
      wanted === "local"
        ? order.includes(sectionOf(s, off, kind))
        : sectionOf(s, off, kind) === wanted,
    );
    const inPick = from ? of.filter((s) => fromPick(s, from)) : [];
    const voiced = (s: ScoredStream) => !audio || hasAudio(s, audio);
    // With a language it is the one that surely has it, not the best picture that may.
    const first = (list: ScoredStream[]) =>
      audio === "sub" || audio === "dub"
        ? (list.find(voiced) ?? list[0])
        : languageFirst(list, wish)[0];
    if (keeps) {
      const these = inPick.length > 0 ? inPick : of;
      const next = nextStream(audio ? these : languageFirst(these, wish), keeps, kindOf);
      if (next && "lacks" in next) {
        setMissed([]);
        setLacking({ of: ofEpisode, voice: keeps });
        return true;
      }
      if (next) {
        swapSource(next.stream);
        return true;
      }
    }
    const best = first(inPick) ?? first(of);
    if (best) swapSource(best);
    return !!best;
  };

  /** Over a file: this once from that server. What is preferred stays the files. */
  const playFrom = (server: ServerPick | null) => {
    const named = server && known.find((s) => fromPick(s, server));
    if (!named) return;
    setLacking(null);
    keepSource(filesOf(work, current).map(asStream)[0] ?? null);
    take(known, sectionOf(named, off, "all"), server);
  };

  // What was tried for this episode, so "Try another" never goes back to it.
  const tried = useRef({ of: "", marks: new Set<string>() });
  if (tried.current.of !== ofEpisode) tried.current = { of: ofEpisode, marks: new Set() };
  if (now) tried.current.marks.add(streamMark(now));
  const [allTried, setAllTried] = useState("");
  const tryAnother = () => {
    const of =
      nowIs && nowIs !== "local" ? known.filter((s) => sectionOf(s, off, kind) === nowIs) : ofKind;
    // The voices that are heard now stay, until there are no others.
    const heard = audio ?? keeps;
    const fits = heard ? of.filter((s) => hasAudio(s, heard)) : of;
    const left = nextToTry(of, tried.current.marks);
    const next = nextToTry(fits, tried.current.marks) ?? (keeps ? undefined : left);
    if (!next && keeps && left) {
      setLacking({ of: ofEpisode, voice: keeps });
      return;
    }
    setLacking(null);
    if (!next) {
      tried.current.marks.clear();
      setAllTried(ofEpisode);
      return;
    }
    setAllTried("");
    tried.current.marks.add(streamMark(next));
    if (pick && !fromPick(next, pick)) {
      // The choice goes back to everybody, without starting anything itself.
      last.current = { ...last.current, pick: null };
      onPick(null);
    }
    swapSource(next);
  };

  const probeOf = `${firstWork.id}:${probe?.season}:${probe?.episode}`;
  const state = asked && asked.of === (open ? ofEpisode : probeOf) ? asked.state : null;
  const hear = useCallback((of: string, next: PickerState) => setAsked({ of, state: next }), []);
  useEffect(() => {
    if (!seek) return;
    if (!here || seek.of !== ofEpisode) return setSeek(null);
    if (!state || !(state.done || state.providers === 0)) return;
    setSeek(null);
    if (!take(state.found, seek.wanted)) setMissed([seek.wanted]);
  }, [seek, state, here, ofEpisode]);
  const online = useOnline();
  const streams = kind !== "local" && order.some((k) => k !== "local");
  const debrids = useDebridClients().length;
  // Only an episode or a film that was asked for can have nothing.
  const count = (of: RealKind) =>
    [...known, ...(state?.found ?? [])].filter((s) => sectionOf(s, off, kind) === of).length;
  const ready = [...known, ...(state?.found ?? [])].filter(
    (s) => s.url && sectionOf(s, off, kind) === "torrents",
  ).length;
  const empty =
    !streams || here
      ? null
      : streamReason({
          kind,
          film,
          settings,
          debrids,
          online,
          providers: state ? state.providers : null,
          done: !!state?.done,
          unreached: state?.unreached,
          found: { torrents: count("torrents"), online: count("online"), ready },
        });

  // Without anybody to ask there is nothing to search for either.
  foundNone.current = (episode) =>
    !here &&
    (gone
      ? sameEpisode(gone.ask.episode, episode)
      : !!empty && (film || sameEpisode(probe, episode)));
  nobody.current = state?.providers === 0 && known.length === 0 ? empty : null;

  const listEpisode = current ?? probe;
  const listable = film || !!listEpisode;
  const openList = () => listable && setList({ meta: work, episode: listEpisode });
  const openListRef = useRef(openList);
  openListRef.current = openList;
  useEffect(() => {
    const on = () => openListRef.current();
    window.addEventListener(LIST_EVENT, on);
    return () => window.removeEventListener(LIST_EVENT, on);
  }, []);

  const place = listPlace(settings.animeListPlace);
  const numbers = !film && !listOnly && kind !== "local" && episodes.length > 0;
  const tools = (
    <div
      data-tool-line
      className="flex min-h-10 flex-wrap items-center justify-between gap-x-6 gap-y-1"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-1">
        {(fromFile ? providers.length > 0 : kind !== "local" && (providers.length > 0 || pick)) && (
          <ServerMenu
            providers={providers}
            pick={pick}
            playing={
              nowFrom
                ? {
                    id: providerId(nowFrom),
                    name: nowFrom.addonName,
                    server: providers.find((p) => p.id === providerId(nowFrom))?.servers.length
                      ? serverName(nowFrom)
                      : undefined,
                  }
                : null
            }
            onPick={fromFile ? playFrom : onPick}
          />
        )}
        {here && nowIs !== "local" && known.length > 1 && (
          <ToolButton
            onClick={tryAnother}
            title={t("Goes on from the same second, from the next server that has it")}
          >
            {t("Try another")}
          </ToolButton>
        )}
        {kind !== "local" && (!here || (boxed && !large)) && listable && ofKind.length > 0 && (
          <ToolButton onClick={openList} title={t("Everything that was found, to choose from")}>
            {t("Choose by hand")}
          </ToolButton>
        )}
        {typeof voices === "function" ? voices(here && now ? { voices: voice } : null) : voices}
        {allTried === ofEpisode && here && (
          <p role="status" className="text-[13.5px] text-ink-subtle">
            {t("That was the last one.")}
          </p>
        )}
        {quiet && (
          <p role="status" className="calm-in text-[14px] text-ink-muted">
            {t("Looking for the best source")}
          </p>
        )}
        {quiet ? null : gone && !open ? (
          <NothingHere
            of={meta.id}
            what={
              film || !gone.ask.episode
                ? undefined
                : t("Episode {n}", { n: gone.ask.episode.episode })
            }
            reason={gone.why}
            onAgain={() => play(gone.ask.meta, gone.ask.episode, gone.ask.resume)}
          />
        ) : (
          empty && !open && <NothingHere of={meta.id} reason={{ ...empty, again: false }} />
        )}
        {!anime &&
          !open &&
          !empty &&
          !gone &&
          !quiet &&
          streams &&
          (first || film) &&
          ofKind.length === 0 &&
          !state?.done && (
            <p role="status" className="text-[14px] text-ink-subtle">
              {t("Looking for the best source")}
            </p>
          )}
      </div>
      {boxed ? (
        <div data-list-switches="" className="flex items-center gap-3">
          {place !== "hidden" && <LookSwitch look={look} onLook={setLook} />}
          <PlaceSwitch place={place} onPlace={(animeListPlace) => update({ animeListPlace })} />
        </div>
      ) : (
        numbers && !here && <LookSwitch look={look} onLook={setLook} />
      )}
    </div>
  );

  // Nothing to choose or to say: no empty line either.
  const toolLine = (anime || kind !== "local" || !!voices) && tools;
  const isLanguage = !!audio && audio !== "sub" && audio !== "dub";
  /** Said once, calmly: what plays is not in a language of theirs, or nobody can say. */
  const notMine = (() => {
    if (!here || !now || !nowIs || audio === "sub" || audio === "dub") return null;
    const language = audio ?? wish.mine[0];
    if (!language || (!audio && anime)) return null;
    const { fit } = fitOf(
      nowIs === "local"
        ? {
            title: now.resolvedFilename,
            audioLanguages: parseLanguages(now.resolvedFilename ?? ""),
          }
        : now,
      wish,
    );
    if (fit === "original")
      return t("Not found in {language}, so it plays in its original language, with subtitles.", {
        language: t(language),
      });
    if (fit === "foreign")
      return t("Not found in {language}, so it plays as it is.", { language: t(language) });
    return fit === "unsure" && audio && spokenIn(now).several
      ? t("Several languages, but {language} is not named.", { language: t(language) })
      : null;
  })();
  const wrongVoice =
    here && audio && !isLanguage && nowIs && voice !== "dual" && (voice ?? "sub") !== audio;

  const slot = useChoicesSlot();
  /** What became of the choice, once something plays. */
  const told = "text-[13.5px] text-ink-subtle";
  const said = here && (
    <>
      {kind !== "all" && missed.length > 0 && nowIs && nowIs !== kind && (
        <p className={told}>
          {nowOrigin === "unsure"
            ? t(NOT_FOUND[film ? "film" : "episode"][kind])
            : kind === "local"
              ? t("Not on this device, so it plays from {place}.", { place: t(PLACE[nowIs]) })
              : t("Nothing found there, so it plays from {place}.", { place: t(PLACE[nowIs]) })}
        </p>
      )}
      {seek && (
        <p role="status" className={told}>
          {t("Looking for the best source")}
        </p>
      )}
      {lacking?.of === ofEpisode && (
        <p role="status" data-lacks={lacking.voice} className={told}>
          {lacking.voice === "dub"
            ? t("No more dub here for this episode, so nothing was changed.")
            : t("Only a dub there for this episode, so nothing was changed.")}{" "}
          <button
            type="button"
            onClick={() => onVoice?.(otherVoice(lacking.voice))}
            className="font-medium text-ink underline-offset-4 hover:underline focus-visible:underline"
          >
            {lacking.voice === "dub" ? t("Play with subtitles") : t("Play the dub")}
          </button>
        </p>
      )}
      {(wrongVoice || notMine) && lacking?.of !== ofEpisode && (
        <p className={told}>
          {notMine
            ? notMine
            : audio === "dub"
              ? t("No dub here for this episode, so it plays with subtitles.")
              : t("Only a dub here for this episode.")}
        </p>
      )}
    </>
  );
  const playing = here && (
    <div data-playing-choices="" className="flex flex-col gap-1">
      {tools}
      {said}
    </div>
  );

  // With one of the two switched off, the list holds only the other.
  const streaming = order.filter((k) => k !== "local");
  const oneStream = streaming.length === 1 ? streaming[0] : undefined;
  const full = list && (
    <div data-popover-menu="" className="fixed inset-0 z-[70] bg-canvas">
      {list.over && <WholeScreen />}
      <PlayPicker
        docked
        tab={kind}
        onlyKind={kind === "torrents" || kind === "online" ? kind : oneStream}
        meta={list.meta}
        episode={list.episode}
        autoPlay={false}
        resume
        onLeave={() => setList(null)}
      />
    </div>
  );

  const rest = {
    episodes,
    chosen: chosen?.id ?? null,
    next: first?.id,
    onChoose: (ep: KitsuEpisode) => {
      const p = progressFor(ep);
      play(metaForEp?.(ep) ?? meta, playOf(ep), !p.watched && p.ratio > 0.01);
    },
    progressFor,
    spoilerFor,
    onContextMenu,
  };

  const seeking = here && seek && (
    <div hidden>
      <PlayPicker
        key={`${seek.of}:${seek.wanted}`}
        inline
        tab={kind}
        onlyKind={seek.wanted}
        meta={work}
        episode={current}
        autoPlay={false}
        onState={(next) => hear(seek.of, next)}
      />
    </div>
  );
  const search = ask && !here && (
    <PlayPicker
      key={`${ask.n}:${ask.from}`}
      inline
      inStage
      over={ask.large}
      tab={kind}
      onlyKind={ask.from === "any" ? undefined : ask.from === "online" ? "online" : "torrents"}
      audio={ask.from === "any" ? undefined : (audio ?? undefined)}
      audioFirst={anime ? (audio ?? undefined) : undefined}
      server={ask.attempt ? null : pick}
      attempt={ask.attempt}
      startAtMs={ask.startAtMs}
      continuation={ask.continuation}
      onState={(next) => {
        hear(`${ask.meta.id}:${ask.episode?.season}:${ask.episode?.episode}`, next);
        if (ask.quiet && next.found.length > 0) setAsk({ ...ask, quiet: false });
      }}
      meta={ask.meta}
      episode={ask.episode}
      autoPlay
      resume={ask.resume}
      onNothing={
        ask.from !== "any" && order.some((k) => k !== ask.from && !ask.missed.includes(k))
          ? () =>
              start(
                ask.meta,
                ask.episode,
                ask.resume,
                [...ask.missed, ask.from as RealKind],
                kind,
                {
                  attempt: ask.attempt,
                  startAtMs: ask.startAtMs,
                  continuation: ask.continuation,
                  large: ask.large,
                },
              )
          : undefined
      }
      onEmpty={(why) => {
        setGone({ ask, why });
        setAsk(null);
      }}
      onLeave={() => setAsk(null)}
    />
  );

  if (boxed) {
    const server = nowIs === "online" ? serverName(now as Partial<ScoredStream>) : null;
    const picked =
      now && nowIs
        ? [
            nowOrigin === "usenet"
              ? t("Usenet")
              : nowOrigin === "unsure"
                ? t("Source not stated")
                : t(PLACE[nowIs]),
            now.resolution ?? /\d{3,4}p/.exec(now.resolvedFilename ?? "")?.[0],
            voice ? (
              <VoiceMark key="voice" kind={voice} />
            ) : (
              !anime &&
              (now.audioLanguages ?? [])
                .slice(0, 2)
                .map((l) => t(l))
                .join(", ")
            ),
            now.size ? fmtBytes(now.size) : null,
            nowIs === "torrents" && now.cachedSlugs?.length ? t("Ready at once") : null,
            server,
          ].filter(Boolean)
        : [];
    const others = (columns: boolean) =>
      waiting ? (
        <EpisodeSideWait columns={columns} count={waiting} />
      ) : look === "numbers" ? (
        <EpisodeNumbers {...rest} className={columns ? "max-h-[26rem]" : "min-h-0"} />
      ) : (
        <EpisodeSideList
          pictures
          columns={columns}
          {...rest}
          className={columns ? "max-h-[34rem]" : "min-h-0"}
        />
      );
    return (
      <div
        ref={top}
        data-episode-place={kind}
        data-open=""
        className="anime-stage-top flex flex-col gap-4"
      >
        {line}
        {slot && large ? createPortal(playing, slot) : tools}
        <div
          data-list-place={place}
          className="anime-stage grid gap-x-7 gap-y-4"
          style={stageStyle(shape)}
        >
          <div className="flex min-w-0 flex-col gap-3">
            <div
              ref={stage}
              data-player-stage=""
              className="relative w-full overflow-hidden rounded-lg bg-black"
              style={{ contain: "layout paint", aspectRatio: "var(--stage-shape)" }}
            >
              {!large && search}
            </div>
            <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
              <div className="min-w-0">
                <p className="text-[14px] text-ink-muted">{meta.name}</p>
                <h4
                  className={`text-[18px] font-medium leading-snug text-ink ${chosen && spoilerFor?.(chosen).title ? SPOILER_TEXT_CLASS : ""}`}
                >
                  {chosen
                    ? `${chosen.number}. ${chosen.title || t("Episode {n}", { n: chosen.number })}`
                    : [current?.episode, current?.name].filter(Boolean).join(". ")}
                </h4>
                <p
                  data-picked=""
                  className="mt-0.5 flex min-h-6 flex-wrap items-center gap-x-3 text-[14px] text-ink-muted"
                >
                  <span>
                    {picked.length > 0
                      ? picked.flatMap((p, i) => (i ? [" · ", p] : [p]))
                      : t("Looking for the best source")}
                  </span>
                </p>
                {!(slot && large) && said}
              </div>
              <button
                type="button"
                onClick={() => {
                  setAsk(null);
                  if (here) exitPlayer();
                }}
                className="flex items-center gap-1.5 rounded-sm py-1 text-[14px] font-medium text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
              >
                <X size={16} strokeWidth={2.2} />
                {t("All episodes")}
              </button>
            </div>
          </div>
          {place === "beside" && (
            <div className="relative min-h-64">
              <div className="flex max-h-96 flex-col lg:absolute lg:inset-0 lg:max-h-none">
                {others(false)}
              </div>
            </div>
          )}
        </div>
        {place === "below" && others(true)}
        {listOnly && <ViewOverride value={caught}>{children}</ViewOverride>}
        {large && search && <PlayCover onLeave={() => setAsk(null)}>{search}</PlayCover>}
        {seeking}
        {full && createPortal(full, document.body)}
      </div>
    );
  }

  // The page is the same before, while and after something plays; only what is over it changes.
  return (
    <div data-episode-place={kind} className="flex flex-col gap-4">
      {line}
      {!here ? toolLine : slot ? createPortal(playing, slot) : playing}
      {head}
      <ViewOverride value={caught}>
        {numbers && look === "numbers" ? (
          <EpisodeNumbers {...rest} className="max-h-[34rem]" />
        ) : (
          children
        )}
      </ViewOverride>
      {!open && (first || film) && kind !== "local" && order.some((k) => k !== "local") && (
        <div hidden>
          <PlayPicker
            inline
            tab={kind}
            onlyKind={kind === "all" ? oneStream : kind}
            meta={firstWork}
            episode={probe}
            autoPlay={false}
            onState={(next) => hear(probeOf, next)}
          />
        </div>
      )}
      {search &&
        (quiet ? (
          <div hidden>{search}</div>
        ) : (
          <PlayCover onLeave={() => setAsk(null)}>{search}</PlayCover>
        ))}
      {seeking}
      {full && createPortal(full, document.body)}
    </div>
  );
}

function WholeScreen() {
  useFilmFullscreen(true);
  return null;
}

/** What is spoken in it, as far as its name or its add-on says. */
const spoken = (now: NonNullable<ReturnType<typeof useNowPlaying>>, kind: RealKind) =>
  kind === "local"
    ? fileVoices({ filename: now.resolvedFilename ?? now.name ?? "" })
    : (voicesOf(now)?.kind ?? null);

function useOnline(): boolean {
  const [on, setOn] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const look = () => setOn(navigator.onLine !== false);
    window.addEventListener("online", look);
    window.addEventListener("offline", look);
    return () => {
      window.removeEventListener("online", look);
      window.removeEventListener("offline", look);
    };
  }, []);
  return on;
}

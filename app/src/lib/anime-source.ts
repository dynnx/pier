import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Meta } from "@/lib/cinemeta";
import type { DownloadItem } from "@/lib/download/downloads-store";
import type { LocalEntry } from "@/lib/local-library";
import { useActiveKid } from "@/lib/profiles";
import { peekPickerCache, subscribePickerCache } from "@/lib/picker-cache";
import { useSettings } from "@/lib/settings";
import { writePlayerPrefs } from "@/lib/player-prefs";
import { parseLanguages } from "@/lib/streams/parser/parser-language";
import { kindsOn, sourceKind } from "@/lib/streams/source-kinds";
import { useChildFilter } from "@/lib/streams/child-filter";
import { stillAllowed, streamLimitsOf } from "@/lib/streams/limits";
import { languageFirst } from "@/lib/my-languages/choose";
import { speaks, spokenIn } from "@/lib/my-languages/spoken";
import { wordsOf } from "@/lib/streams/source-name";
import { mainVoice, wantedVoice } from "@/lib/voice-choice";
import { streamVoices, voicesOf, type Voices } from "@/lib/stream-voices";
import type { ScoredStream } from "@/lib/streams/types";
import type { PlaybackContinuation } from "@/lib/playback-history";
import type { PlayEpisode, PlayerSrc, PlayerStreamRef } from "@/lib/view";

export { kindsOn, sourceKind };

/** Where the page of a title plays from. "all" is the page as it always was. */
export type SourceKind = "all" | "local" | "torrents" | "online";
export type AudioKind = "sub" | "dub";
/** Sub or Dub on an anime page, a spoken language ("German") on every other. */
export type Voice = AudioKind | (string & {});
export const SOURCE_KINDS: SourceKind[] = ["all", "local", "torrents", "online"];

/** Whether a stream has this audio. Unknown counts as subtitled, as most anime is. */
export function hasAudio(s: Pick<ScoredStream, "audioLanguages">, audio: Voice): boolean {
  if (audio !== "sub" && audio !== "dub") return speaks(spokenIn(s).languages, audio) !== null;
  const known = streamVoices(s as ScoredStream, true)?.kind ?? "sub";
  return known === "dual" || known === audio;
}

/** The same for a file, to choose by. */
export const fileAudio = (file: Pick<LocalEntry, "filename">): Voices => fileVoices(file) ?? "sub";
/** What a file's name says of its voices, to show. */
export const fileVoices = (file: Pick<LocalEntry, "filename">): Voices | null =>
  voicesOf({ name: file.filename })?.kind ?? null;

/** Whether a file has the wanted voices, or does not say that it has only others. */
export function fileFits(file: Pick<LocalEntry, "filename">, audio: Voice): boolean {
  if (audio === "sub" || audio === "dub") {
    const has = fileAudio(file);
    return has === "dual" || has === audio;
  }
  const spoken = parseLanguages(file.filename);
  return spoken.length === 0 || spoken.includes(audio) || spoken.includes("Multi");
}

/** What an add-on calls the place a stream comes from: the first line of its name. */
export function serverName(s: Partial<ScoredStream>): string {
  return wordsOf(oldServerName(s)) || wordsOf(s.addonName) || s.addonName || "";
}
/** As it was written, pictures and all: what is saved from before is still found by it. */
const oldServerName = (s: Partial<ScoredStream>) =>
  (s.name ?? "")
    .split("\n")[0]
    .replace(/\b(\d{3,4}p|4k)\b/gi, "")
    .trim() ||
  s.addonName ||
  "";

/** The place somebody chose to play from: one they installed, and one server in it. */
export type ServerPick = { id: string; name: string; server?: string };
/** Which installed one a stream is from. Its address can hold a key, so only a short print is kept. */
export function providerId(s: Partial<ScoredStream>): string {
  let print = 5381;
  for (const c of s.addonUrl ?? "") print = ((print * 33) ^ c.charCodeAt(0)) >>> 0;
  return `${s.addonId ?? ""}${s.addonUrl ? `#${print.toString(36)}` : ""}`;
}
export const fromPick = (s: Partial<ScoredStream>, pick: ServerPick) =>
  providerId(s) === pick.id &&
  (!pick.server || serverName(s) === pick.server || oldServerName(s) === pick.server);

export type Provider = ServerPick & { servers: { name: string; resolution: string; voices: Voices | null }[] };
/** Who has an episode, in the order it was found; the servers only where one has several. */
export function providersOf(streams: ScoredStream[]): Provider[] {
  const all = new Map<string, Provider>();
  for (const s of streams) {
    const id = providerId(s);
    const one = all.get(id) ?? { id, name: s.addonName || s.addonId || "?", servers: [] };
    all.set(id, one);
    const name = serverName(s);
    if (sourceKind(s) !== "online") continue;
    const voices = streamVoices(s, true)?.kind ?? null;
    const server = one.servers.find((x) => x.name === name);
    if (!server) one.servers.push({ name, resolution: s.resolution, voices });
    else if (voices && server.voices !== voices) server.voices = server.voices ? "dual" : voices;
  }
  const names = [...all.values()].map((p) => p.name);
  return [...all.values()].map((p, i) => ({
    ...p,
    name: names.indexOf(p.name) === i ? p.name : `${p.name} ${names.slice(0, i + 1).filter((n) => n === p.name).length}`,
    servers: p.servers.length > 1 ? p.servers : [],
  }));
}

/** What tells one stream from another, also once it plays. */
export const streamMark = (s: Partial<ScoredStream> | PlayerStreamRef) =>
  [s.infoHash ?? "", s.fileIdx ?? "", s.addonId, s.name, s.title].join("|");
/** The next one to try: from another server while there is one, then what is left. */
export function nextToTry(streams: ScoredStream[], tried: Set<string>): ScoredStream | undefined {
  const place = (s: ScoredStream) => `${providerId(s)}|${sourceKind(s) === "online" ? serverName(s) : ""}`;
  const seen = new Set(streams.filter((s) => tried.has(streamMark(s))).map(place));
  const left = streams.filter((s) => !tried.has(streamMark(s)));
  return left.find((s) => !seen.has(place(s))) ?? left[0];
}

/** Whether the new anime page is on. A child keeps the page as it was. */
export function useNewAnimePage(): boolean {
  const { settings } = useSettings();
  const child = useActiveKid() !== null;
  return settings.animeSourceSwitch && !child;
}

// One choice per show on this device; it does not sync.
const KEY = "harbor.anime-source.v1";
/** `picked` once somebody chose Sub or Dub; until then "All" plays exactly what it always did. */
type Choice = {
  kind?: SourceKind;
  audio: AudioKind;
  picked?: boolean;
  /** What it was first heard in, so another source does not change it either. */
  heard?: AudioKind;
  language?: string | null;
  picks?: Partial<Record<SourceKind, ServerPick | null>>;
};
const NONE: Choice = { audio: "sub" };
let choices: Record<string, Choice> | null = null;
const listeners = new Set<() => void>();
function read(): Record<string, Choice> {
  if (choices) return choices;
  try {
    choices = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Choice>;
  } catch {
    choices = {};
  }
  return choices ?? {};
}
export function setAnimeSource(show: string, next: Partial<Choice>): void {
  choices = { ...read(), [show]: { ...NONE, ...read()[show], ...next } };
  try {
    localStorage.setItem(KEY, JSON.stringify(choices));
  } catch {
    /* It lasts until Pier closes. */
  }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export function useAnimeSource(show: string): Choice {
  return useSyncExternalStore(subscribe, () => read()[show] ?? NONE);
}

/** Sub or Dub as chosen for a show; its seasons can go by ids of their own. */
export function pickAudio(shows: string[], audio: AudioKind): void {
  for (const id of new Set(shows)) setAnimeSource(id, { audio, picked: true });
}
export function rememberHeard(shows: string[], heard: AudioKind): void {
  for (const id of new Set(shows)) if (!read()[id]?.heard) setAnimeSource(id, { heard });
}
/** The spoken language chosen for a series or a film; null is any. The player keeps to it too. */
export function pickLanguage(show: string, language: string | null): void {
  setAnimeSource(show, { language });
  writePlayerPrefs(show, { audioLang: language ?? undefined });
}
export function useWantedAudio(show: string): Voice | null {
  const c = useAnimeSource(show);
  const { settings } = useSettings();
  if (!useNewAnimePage()) return null;
  if (c.language) return settings.animeAudioSwitch ? c.language : null;
  return wantedVoice(c, mainVoice(settings.animeMainVoice));
}
/** The ones with the wanted voices first, otherwise in their own order. Nothing is dropped. */
export function wantedFirst(streams: ScoredStream[], audio: Voice | null): ScoredStream[] {
  if (!audio) return streams;
  // One that only says "Multi" comes after those that surely have the language.
  if (audio !== "sub" && audio !== "dub") return languageFirst(streams, { mine: [], only: audio });
  return [
    ...streams.filter((s) => hasAudio(s, audio)),
    ...streams.filter((s) => !hasAudio(s, audio)),
  ];
}

/** An episode's work is described anew at every drawing; the same one stays the same object. */
export function useSameMeta(meta: Meta): Meta {
  const kept = useRef(meta);
  if (kept.current.id !== meta.id || kept.current.name !== meta.name) kept.current = meta;
  return kept.current;
}

/** What a page offers and what is chosen on it: the same for a show, a series and a film. */
export function useSourceChoice(id: string, shown: boolean) {
  const { settings } = useSettings();
  const source = useAnimeSource(id);
  const on = useMemo(
    () => kindsOn(settings),
    [settings.animeSourceOrder, settings.animeSourcesOff],
  );
  const kinds = useMemo<SourceKind[]>(
    () => (on.length === 1 ? on : SOURCE_KINDS.filter((k) => k === "all" || on.includes(k))),
    [on],
  );
  const wanted = source.kind ?? settings.animeSourceStart;
  const kind: SourceKind = !shown ? "all" : kinds.includes(wanted) ? wanted : kinds[0];
  return { source, on, kinds, kind };
}

/** The languages that are spoken in what was found, the most frequent first. */
export function languagesOf(streams: Pick<ScoredStream, "audioLanguages">[]): string[] {
  const count = new Map<string, number>();
  for (const s of streams)
    for (const l of new Set(s.audioLanguages ?? []))
      if (l !== "Multi") count.set(l, (count.get(l) ?? 0) + 1);
  return [...count.keys()].sort((a, b) => count.get(b)! - count.get(a)!);
}

const NOTHING: ScoredStream[] = [];
/** Whether a download is of this episode, or of a film; an entry goes by its own id or by the page's. */
export function isDownloadOf(d: DownloadItem, ids: string[], ep?: PlayEpisode): boolean {
  return (
    ids.includes(d.metaId) &&
    (d.season ?? null) === (ep?.season ?? null) &&
    (d.episode ?? null) === (ep?.episode ?? null)
  );
}

/** Leaves out of a kept list what may not play here and now. */
function useAllowed() {
  const { settings } = useSettings();
  const { child, filter } = useChildFilter();
  return useMemo(() => {
    const limits = streamLimitsOf(settings, filter);
    return (list: ScoredStream[], episode: boolean) =>
      list.length ? stillAllowed(list, limits, { child, episode }) : list;
  }, [settings, child, filter]);
}

/** The streams already found for an episode, by whoever asked. Asks nothing itself. */
/**
 * `show` names the page it is for: when the page learns another id for the same show, what was
 * found for this episode stays until the new id has something.
 */
export function useKnownStreams(meta: Meta, episode?: PlayEpisode, show = meta.id): ScoredStream[] {
  const { settings } = useSettings();
  const of = `${show}:${episode?.season}:${episode?.episode}`;
  const [found, setFound] = useState<{ of: string; streams: ScoredStream[] }>({ of: "", streams: [] });
  useEffect(() => {
    // While the same episode is asked again its cache is empty for a moment; what was known stays.
    const look = () => {
      const all = peekPickerCache(meta, episode, settings.animePreferImdbStreams)?.result.picker.all;
      if (all?.length) setFound({ of, streams: all });
    };
    look();
    return subscribePickerCache(look);
  }, [of, meta.id, settings.animePreferImdbStreams]);
  const allowed = useAllowed();
  return useMemo(
    () => (found.of === of ? allowed(found.streams, !!episode) : NOTHING),
    [found, of, allowed, !!episode],
  );
}

/** What was already found for many episodes, by whoever asked. Asks nothing itself. */
export function useKnownForAll(items: { meta: Meta; episode: PlayEpisode }[], on: boolean): ScoredStream[][] {
  const { settings } = useSettings();
  const [turn, setTurn] = useState(0);
  const allowed = useAllowed();
  useEffect(() => (on ? subscribePickerCache(() => setTurn((n) => n + 1)) : undefined), [on]);
  return useMemo(
    () => (on ? items.map((i) => allowed(peekPickerCache(i.meta, i.episode, settings.animePreferImdbStreams)?.result.picker.all ?? NOTHING, true)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, on, turn, settings.animePreferImdbStreams, allowed],
  );
}

export function useAudioChoice(streams: ScoredStream[]) {
  return useMemo(() => {
    const dub = streams.filter((s) => hasAudio(s, "dub"));
    const languages = new Set<string>();
    for (const s of dub)
      for (const l of streamVoices(s, true)?.languages ?? []) languages.add(l);
    return { sub: streams.some((s) => hasAudio(s, "sub")), dub: dub.length > 0, languages: [...languages] };
  }, [streams]);
}

// The player that sits in the page, and what it plays now.
let slot: HTMLElement | null = null;
let playing: PlayerStreamRef | null = null;
let inPage = false;
const placeListeners = new Set<() => void>();
const placeChanged = () => placeListeners.forEach((l) => l());
const subscribePlace = (l: () => void) => {
  placeListeners.add(l);
  return () => void placeListeners.delete(l);
};
export function setPlayerSlot(el: HTMLElement | null): void {
  slot = el;
  placeChanged();
}
export function setPlayerInPage(on: boolean): void {
  inPage = on;
  placeChanged();
}
export function setNowPlaying(ref: PlayerStreamRef | null | undefined): void {
  playing = ref ?? null;
  placeChanged();
}
let shape = 0;
/** The width of the picture through its height, so the page gives it no black bars. 0: unknown. */
export function setPlayerShape(next: number): void {
  if (next === shape || !(next > 0)) return;
  shape = next;
  placeChanged();
}
export const usePlayerShape = () => useSyncExternalStore(subscribePlace, () => shape);
export const usePlayerSlot = () => useSyncExternalStore(subscribePlace, () => slot);
/** The player sits in a page now, so what the page has already is not in its picture. */
export const usePlayerInPage = () => useSyncExternalStore(subscribePlace, () => inPage);
let choicesSlot: HTMLElement | null = null;
/**
 * The place in the player's own list of sources where the page under it puts what is chosen there:
 * the server, Sub or Dub, the language. So it is one choice, and the page has it afterwards too.
 */
export function setChoicesSlot(el: HTMLElement | null): void {
  choicesSlot = el;
  placeChanged();
}
export const useChoicesSlot = () => useSyncExternalStore(subscribePlace, () => choicesSlot);
export const useNowPlaying = () => useSyncExternalStore(subscribePlace, () => playing);

export const SWAP_EVENT = "pier:swap-source";
/** Opens the page's own list of everything that was found. */
export const LIST_EVENT = "pier:list-in-page";
export const PLAY_HERE_EVENT = "pier:play-in-page";
/** Asks the page to play an episode where its episodes are. */
export type PlayHere = {
  meta: Meta;
  /** None for a film. */
  episode?: PlayEpisode;
  resume?: boolean;
  /** false: the list of sources, to choose from. */
  autoPlay?: boolean;
  /** How often this episode was tried already: what failed stays out of the way. */
  attempt?: number;
  /** Starts at this moment, whatever the saved place is. */
  startAtMs?: number;
  continuation?: PlaybackContinuation;
  /** Found already: a file, or a copy on a home server. */
  src?: PlayerSrc;
};
/** Whether a page is there to do it. */
export const canPlayHere = (page: ParentNode = document) =>
  !!page.querySelector("[data-episode-place]");
export const playHere = (detail: PlayHere) =>
  window.dispatchEvent(new CustomEvent(PLAY_HERE_EVENT, { detail }));

/** A file of the person's own, as something the player can change to. */
export const asStream = (f: LocalEntry) =>
  ({ url: f.path, name: f.filename, title: f.filename, parsedTitle: f.filename, addonId: "local", addonName: "Local library", resolution: f.resolution, size: f.size, audioLanguages: [], cached: {}, inLibrary: {}, reasons: [], score: 0, tier: "1080p" }) as unknown as ScoredStream;
export const isOwnFile = (src: { url: string }, ref: PlayerStreamRef) =>
  ref.addonId === "local" || (!ref.addonId && !ref.infoHash && /^(\/|[a-z]:[\\/]|file:)/i.test(src.url));

export const swapSource = (stream: ScoredStream) =>
  window.dispatchEvent(new CustomEvent(SWAP_EVENT, { detail: stream }));
/** Calls off a change that is still on its way. `back` is what plays, if it has to be loaded again. */
export const keepSource = (back: ScoredStream | null) =>
  window.dispatchEvent(new CustomEvent(SWAP_EVENT, { detail: { back } }));

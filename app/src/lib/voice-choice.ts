import type { AudioKind } from "@/lib/anime-source";
import type { Voices } from "@/lib/stream-voices";

/** What somebody mainly watches; "none" is no preference. */
export type MainVoice = "none" | AudioKind;
export const mainVoice = (saved: unknown): MainVoice =>
  saved === "sub" || saved === "dub" ? saved : "none";

type Known = { audio: AudioKind; picked?: boolean; heard?: AudioKind };
/** For one title: what was chosen on it, else what is mainly watched, else what it was heard in. */
export function wantedVoice(title: Known, main: MainVoice): AudioKind | null {
  if (title.picked) return title.audio;
  if (main !== "none") return main;
  return title.heard ?? null;
}

const fits = (voices: Voices | null, wanted: AudioKind) =>
  voices === "dual" || (voices ?? "sub") === wanted;

/** The one to mark: what is heard now, and only while nothing plays what will be asked for. */
export function markedVoice(
  playing: { voices: Voices | null } | null,
  wanted: AudioKind | null,
): AudioKind | null {
  if (!playing) return wanted;
  if (playing.voices === "dual") return wanted;
  return playing.voices ?? "sub";
}

/**
 * The next stream after another source, server, episode or season was chosen. It never changes the
 * voices by itself: with none of the wanted ones it says so, and what plays goes on.
 */
export function nextStream<T>(
  streams: T[],
  wanted: AudioKind | null,
  voicesOf: (s: T) => Voices | null,
): { stream: T } | { lacks: AudioKind } | null {
  if (streams.length === 0) return null;
  if (!wanted) return { stream: streams[0] };
  const stream = streams.find((s) => fits(voicesOf(s), wanted));
  return stream !== undefined ? { stream } : { lacks: wanted };
}
export const otherVoice = (v: AudioKind): AudioKind => (v === "sub" ? "dub" : "sub");

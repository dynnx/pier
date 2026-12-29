import {
  setAnimeSource,
  useNewAnimePage,
  useSourceChoice,
  type SourceKind,
} from "@/lib/anime-source";
import type { Meta } from "@/lib/cinemeta";
import type { SettingsPlace } from "@/lib/big-picture";
import { languageFirst, understood, type Wish } from "@/lib/my-languages/choose";
import { isLivePlaybackSrc } from "@/lib/player/live-src";
import type { Settings } from "@/lib/settings";
import type { SourceFix, SourceReason } from "@/lib/source-reason";
import { streamReason } from "@/lib/source-reason";
import { isLiveType, kindsOff, sectionOf } from "@/lib/streams/source-kinds";
import type { ScoredStream } from "@/lib/streams/types";

export const BP_KIND_NAME: Record<SourceKind, string> = {
  all: "All",
  local: "Local library",
  torrents: "Torrent streaming",
  online: "Online streaming",
};

type Section = "torrents" | "online";
const NONE: readonly string[] = [];
const known = {
  sure: new WeakMap<ScoredStream, Section>(),
  loose: new WeakMap<ScoredStream, Section>(),
};
/**
 * The section a source is in on the tab `tab`. Looked at once for each stream: a stick is slow and
 * a list can have a thousand.
 */
function sectionOn(s: ScoredStream, off: readonly string[], tab: SourceKind): Section {
  // What sectionOf goes by: whether a source that doesn't say where it is from may stand online.
  const loose = off.includes("torrents") && (tab !== "online" || off.includes("local"));
  const seen = known[loose ? "loose" : "sure"];
  const section = seen.get(s) ?? sectionOf(s, off, tab);
  seen.set(s, section);
  return section;
}

/** Only the streams of a kind; the files on the device are no streams. */
export function bpOfKind(streams: ScoredStream[], kind: SourceKind, off = NONE): ScoredStream[] {
  if (kind === "all") return streams;
  return kind === "local" ? [] : streams.filter((s) => sectionOn(s, off, kind) === kind);
}

/**
 * What the source page of a title offers and what is chosen on it, kept the same way as on the
 * computer. No choice for a child, for channels, and for somebody who follows a host in a room.
 */
export function useBpKind({
  meta,
  files,
  follows,
}: {
  meta: Meta;
  /** Files of one's own can be played from here. */
  files: boolean;
  follows: boolean;
}): {
  /** Also with one kind left, when there is nothing to choose from: then `kinds` is empty. */
  shown: boolean;
  kinds: SourceKind[];
  kind: SourceKind;
  setKind: (kind: SourceKind) => void;
} {
  const offered = useNewAnimePage();
  const shown = offered && !follows && !isLiveType(meta.type) && !isLivePlaybackSrc({ meta });
  const choice = useSourceChoice(meta.id, shown);
  const kinds = shown ? choice.kinds.filter((k) => files || k !== "local") : [];
  const kind = kinds.includes(choice.kind) ? choice.kind : "all";
  return {
    shown,
    kinds: kinds.length > 1 ? kinds : [],
    kind,
    setKind: (next) => setAnimeSource(meta.id, { kind: next }),
  };
}

/** What is in a language somebody understands first; the rest from `foreignAt` on. */
export function bpByLanguage(
  streams: ScoredStream[],
  wish: Wish | null,
): { list: ScoredStream[]; foreignAt: number } {
  if (!wish || (!wish.only && wish.mine.length === 0)) return { list: streams, foreignAt: -1 };
  const mine: ScoredStream[] = [];
  const foreign: ScoredStream[] = [];
  for (const s of languageFirst(streams, wish)) (understood(s, wish) ? mine : foreign).push(s);
  return { list: [...mine, ...foreign], foreignAt: foreign.length > 0 ? mine.length : -1 };
}

export function bpKindReason({
  kind,
  film,
  found,
  ...rest
}: Omit<Parameters<typeof streamReason>[0], "kind" | "found"> & {
  /** Also which kinds are switched off: without those a source is counted under the wrong one. */
  settings: Pick<Settings, "animeSourceOrder" | "animeSourcesOff" | "animeSourceSwitch">;
  kind: SourceKind;
  /** Everything that was found, of every kind. */
  found: ScoredStream[];
}): SourceReason | null {
  if (kind === "local")
    return { words: film ? "This film is not on this device yet." : "Not on this device" };
  const off = kindsOff(rest.settings);
  const torrents = found.filter((s) => sectionOn(s, off, kind) === "torrents");
  return streamReason({
    ...rest,
    kind,
    film,
    found: {
      torrents: torrents.length,
      ready: torrents.filter((s) => s.url).length,
      online: found.length - torrents.length,
    },
  });
}

/** Where on the TV the thing stands that puts it right. */
export const BP_FIX: Record<SourceFix, { label: string; to: SettingsPlace | "addons" }> = {
  torrents: { label: "Open settings", to: { cat: "playback", row: "torrents" } },
  never: { label: "Open settings", to: { cat: "playback", row: "neverWithoutDebrid" } },
  debrid: { label: "Open settings", to: { cat: "setup", row: "debrid" } },
  folders: { label: "Open settings", to: { cat: "playback", row: "playbackSource" } },
  providers: { label: "Add a provider", to: "addons" },
};

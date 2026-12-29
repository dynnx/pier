import type { Settings } from "@/lib/settings";
import { torrentsOff } from "@/lib/torrent/direct-gate";
import { isPierWeb } from "@/lib/web/flag";

/*
 * "Where should Pier play from?": the settings Pier has for it, as one question. Setup asks it;
 * Settings has the same switches under "Where titles play from". The question before the first torrent that plays directly stays as it is.
 */

export type Source = Settings["animeSourceOrder"][number];
/** Debrid only, or directly too. */
export type TorrentHow = "debrid" | "direct";
export type SourceAnswer = { kinds: Source[]; how?: TorrentHow };

/** As they are asked. A browser has no files of the person's own to play. */
export const sourcesAsked = (): Source[] =>
  isPierWeb() ? ["torrents", "online"] : ["torrents", "online", "local"];

const FIELDS = [
  "torrentsDisabled",
  "directTorrentStream",
  "neverWithoutDebrid",
  "animeSourcesOff",
  "animeSourceStart",
] as const;
type Fields = Pick<Settings, (typeof FIELDS)[number]>;

export const sourceFields = (from: Settings): Fields =>
  Object.fromEntries(FIELDS.map((key) => [key, from[key]])) as Fields;

const list = (saved: unknown): Source[] => (Array.isArray(saved) ? (saved as Source[]) : []);

/** The answer the settings give now. */
export function sourcesNow(settings: Fields): SourceAnswer {
  const off = list(settings.animeSourcesOff);
  const kinds = sourcesAsked().filter(
    (kind) => !off.includes(kind) && !(kind === "torrents" && torrentsOff(settings)),
  );
  return { kinds, how: settings.neverWithoutDebrid ? "debrid" : "direct" };
}

/** Whether somebody chose anything here before. */
export const sourcesChosen = (settings: Fields): boolean =>
  torrentsOff(settings) ||
  !!settings.neverWithoutDebrid ||
  list(settings.animeSourcesOff).length > 0;

/** Lets torrents play again. The question before the first one that plays directly stays. */
export const torrentsOn = { torrentsDisabled: false, directTorrentStream: true } as const;

/** What an answer changes, and nothing that was not asked. At least one source is chosen. */
export function sourcesPatch(settings: Fields, { kinds, how }: SourceAnswer): Partial<Fields> {
  const now = sourcesNow(settings);
  const added = kinds.filter((kind) => !now.kinds.includes(kind));
  const gone = now.kinds.filter((kind) => !kinds.includes(kind));
  const off = list(settings.animeSourcesOff).filter((kind) => !added.includes(kind));
  const patch: Partial<Fields> = { animeSourcesOff: [...off, ...gone] };
  const start = settings.animeSourceStart;
  if (start !== "all" && gone.includes(start)) patch.animeSourceStart = "all";
  if (added.includes("torrents") && torrentsOff(settings)) Object.assign(patch, torrentsOn);
  if (gone.includes("torrents")) patch.torrentsDisabled = true;
  if (kinds.includes("torrents") && how && how !== now.how)
    patch.neverWithoutDebrid = how === "debrid";
  return patch;
}

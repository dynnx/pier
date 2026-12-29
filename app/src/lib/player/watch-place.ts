import { useSyncExternalStore } from "react";
import type { PlayHere } from "@/lib/anime-source";
import type { Meta } from "@/lib/cinemeta";
import type { Frame, PickerOptions, PlayEpisode, PlayerSrc } from "@/lib/view";

/** Something a title's page plays as soon as it is there. `n` counts up, so none starts twice. */
export type PagePlay = PlayHere & { n: number };

type MetaFrame = Extract<Frame, { kind: "meta" }>;
type Around = {
  /** The pages with a player in them are switched on, and no child is here. */
  on: boolean;
  bigPicture: boolean;
  /** Watch Together: everybody sees the same player. */
  together: boolean;
  online: boolean;
};

/** Titles that have a page. A channel, a match, a video of a site or a sound has none. */
const HAS_PAGE = /^(tt\d|tmdb:|tvdb:|kitsu:|mal:|anilist:|anidb:)/;
const NATIVE = /^(kitsu|mal|anilist|anidb):/;

const isPlay = (f: Frame) => f.kind === "player" || f.kind === "picker";
/** The pages, without what plays or is chosen on top of them. */
export function pagesOf(stack: Frame[]): Frame[] {
  let end = stack.length;
  while (end > 1 && isPlay(stack[end - 1])) end--;
  return stack.slice(0, end);
}
/** What already plays: in its page, over it, or in a player with no page of its own. */
function playsNow(stack: Frame[]): "page" | "large" | "full" | null {
  const top = stack
    .slice(pagesOf(stack).length)
    .reverse()
    .find((f) => f.kind === "player");
  if (top?.kind !== "player") return null;
  return top.src.pageDocked === undefined ? "full" : top.src.pageDocked ? "page" : "large";
}
export const isLarge = (stack: Frame[]) => playsNow(stack) === "large";

export type VideoPlace = "fullscreen" | "page";
/** What was chosen in Settings; anything unknown is the start, over everything. */
export const videoPlace = (saved: unknown): VideoPlace =>
  saved === "page" ? "page" : "fullscreen";

/** Only an episode has a list to stay beside. A film is over everything, whatever was chosen. */
export const isEpisode = (meta: Pick<Meta, "type">, episode?: PlayEpisode): boolean =>
  !!episode && meta.type !== "movie";

/**
 * THE rule for where a video is: over everything, unless `boxes` says that this person chose to have
 * episodes in the page of their title. `pageDocked: false` says that this page lies under the player.
 */
export const placed = (src: PlayerSrc, boxes: boolean): PlayerSrc =>
  src.pageDocked && !(boxes && isEpisode(src.meta, src.episode))
    ? { ...src, pageDocked: false }
    : src;

/**
 * Whether a title has a page that finds and starts what plays, and that is there again after it.
 * Everything without such a page opens the player only:
 * live TV, sports, trailers, own channels, video sites, Watch Together, Big Picture, a child's
 * profile, saved files on the Downloads page, and Pier without internet.
 */
export function playsInPage(stack: Frame[], meta: Meta, around: Around, src?: PlayerSrc): boolean {
  if (!around.on || around.bigPicture || around.together || !around.online) return false;
  if (!HAS_PAGE.test(meta.id ?? "")) return false;
  if (playsNow(stack) === "full" || pagesOf(stack).at(-1)?.kind === "downloads") return false;
  if (!src) return true;
  return !(
    src.isLive ||
    src.isReplay ||
    src.match ||
    src.officialBroadcast ||
    src.ownServer ||
    src.ownChannel ||
    src.forAirPlay ||
    src.pageDocked !== undefined ||
    src.sportsDocked !== undefined ||
    src.pipDocked
  );
}

/** Only what starts by itself: a list to choose from stays a list, and a download is no play. */
export const startsByItself = (opts?: PickerOptions) =>
  opts?.autoPlay === true && opts.intent !== "download" && !opts.ownChannel;

/** The page of a title. An anime is opened at the work its episode belongs to. */
export function pageMeta(meta: Meta, episode?: PlayEpisode): Meta {
  if (NATIVE.test(meta.id)) return meta.type === "movie" ? meta : { ...meta, type: "series" };
  const stream = /^(kitsu:\d+):\d+$/.exec(episode?.kitsuStreamId ?? "")?.[1];
  const work = stream ?? (NATIVE.test(episode?.sourceMetaId ?? "") ? episode?.sourceMetaId : null);
  return work ? { ...meta, id: work, type: "series" } : meta;
}

const hintOf = (e?: PlayEpisode) =>
  e && { season: e.imdbSeason ?? e.season, episode: e.imdbEpisode ?? e.episode };

export const isPageOf = (top: Frame | undefined, meta: Meta, ep?: PlayEpisode): top is MetaFrame =>
  top?.kind === "meta" &&
  (top.meta.id === pageMeta(meta, ep).id || [top.meta.id, top.play?.meta.id].includes(meta.id));

/** The page of this title on top: the one that is there already, or a new one. */
function withPage(stack: Frame[], meta: Meta, episode?: PlayEpisode): [Frame[], MetaFrame] {
  const pages = pagesOf(stack);
  const top = pages.at(-1);
  if (isPageOf(top, meta, episode)) return [pages.slice(0, -1), top];
  const page = pageMeta(meta, episode);
  const hint = hintOf(episode);
  return [pages, { kind: "meta", meta: page, ...(hint ? { episodeHint: hint } : {}) }];
}

/** The search for a source over the title's page, so going back lands there. */
export function pageUnder(stack: Frame[], meta: Meta, episode?: PlayEpisode): Frame[] {
  const [under, page] = withPage(stack, meta, episode);
  const playing = stack.slice(pagesOf(stack).length).filter((f) => f.kind === "player");
  return [...under, page, ...playing];
}

/** The pages with this title on top, which finds it and starts it. */
export function playInPage(stack: Frame[], play: PagePlay): Frame[] {
  const [under, page] = withPage(stack, play.meta, play.episode);
  return [...under, { ...page, play }];
}

/** Something found already that is to play in the page of its title, which starts it there. */
export const openInPage = (stack: Frame[], src: PlayerSrc, n: number): Frame[] =>
  playInPage(stack, { n, meta: src.meta, episode: src.episode, src });

/** Something found already, as a saved link or one chosen from the list, over the page of its title. */
export function openOverPage(stack: Frame[], src: PlayerSrc): Frame[] {
  const [under, page] = withPage(stack, src.meta, src.episode);
  return [...under, page, { kind: "player", src: { ...src, pageDocked: false } }];
}

let given = 0;
let taken = 0;
export const nextPlay = () => ++given;
/** Going back to a page shows it; what it played before does not start again. */
export function takePlay(n: number): boolean {
  if (n <= taken) return false;
  taken = n;
  heard.forEach((l) => l());
  return true;
}
const heard = new Set<() => void>();
/** Whether a page still has to start this one, so its place is held until then. */
export const usePlayWaits = (n: number | undefined) =>
  useSyncExternalStore(
    (l) => {
      heard.add(l);
      return () => void heard.delete(l);
    },
    () => n !== undefined && n > taken,
  );

type Ep = Partial<PlayEpisode> | null | undefined;
/** The same episode, though a card and a page count it in their own ways. */
export function isSameEpisode(a: Ep, b: Ep): boolean {
  if (!a || !b) return false;
  if (a.kitsuStreamId && b.kitsuStreamId) return a.kitsuStreamId === b.kitsuStreamId;
  if (
    a.imdbSeason != null &&
    a.imdbEpisode != null &&
    b.imdbSeason != null &&
    b.imdbEpisode != null
  )
    return a.imdbSeason === b.imdbSeason && a.imdbEpisode === b.imdbEpisode;
  return a.season === b.season && a.episode === b.episode;
}

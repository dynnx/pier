import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Info,
  ListPlus,
  ListVideo,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Play } from "@/components/icons/play-filled";
import type { Slide } from "@/components/hero-carousel";
import { MenuItem, MenuSeparator, SplitButton, buttonClass } from "@/components/studio";
import { useAuth } from "@/lib/auth";
import type { Meta } from "@/lib/cinemeta";
import type { ContinueDismiss } from "@/lib/continue-card-actions";
import { cwPlaybackAt } from "@/lib/cw-order";
import { BANNER, FULL_HOME_BANNER, LIBRARY_BANNER } from "@/lib/banner-size";
import { useCardMenu } from "@/lib/context-menu";
import { getHeroEnded, setHeroEnded } from "@/lib/hero-ended";
import {
  getHeroMuted,
  setHeroMuted,
  subscribeHeroMuted,
  syncHeroMutedFromSetting,
} from "@/lib/hero-mute";
import { useT, useUiLanguage } from "@/lib/i18n";
import type { ChannelStat } from "@/lib/iptv/channel-stats";
import { useLivingArt } from "@/lib/living-color";
import { peekCachedLogo, resolveLogo } from "@/lib/logo";
import { resolveMeta } from "@/lib/meta-resource";
import { useProfiles } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import {
  isAnimeCwItem,
  libraryMetaType,
  resolvedEpisodeCoords,
  type LibraryItem,
} from "@/lib/stremio";
import { useTitleLogo } from "@/lib/title-logo";
import {
  fetchFirstTrailer,
  resolveTrailerQuality,
  trailerSrc,
  type TrailerInfo,
} from "@/lib/trailer";
import { resolveTrailerCandidates } from "@/lib/trailer-resolver";
import { useTrailerVideo } from "@/lib/use-trailer-video";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { observe, usePageVisible } from "@/lib/visibility";
import { useView, type View } from "@/lib/view";
import { toggleWatchlist, useInWatchlist } from "@/lib/watchlist";
import { titleArt, useTitleArt, useTitleArtBook } from "@/lib/title-art";
import { cwCommandsFor } from "./cw-commands";
import {
  bannerArt,
  bannerCandidates,
  tooSmallForBanner,
  useBannerBackdropSize,
  wideArt,
} from "./hero-art";
import { channelInitials, playLiveStat } from "./live-channels";
import { relativeAgo } from "./relative-time";
import "./studio-home.css";

/** The size of the banner on show: the shared one, or the lower one of Library. */
const BannerSizes = createContext(BANNER);

export type StudioHeroSlide =
  | { kind: "cw"; key: string; item: LibraryItem }
  | { kind: "live"; key: string; stat: ChannelStat }
  | { kind: "featured"; key: string; slide: Slide };

const ROTATE_MS = 10_000;
const ROTATE_TRAILER_MS = 22_000;
const TRAILER_LINGER_MS = 2_500;
const MAX_CW = 4;
const MAX_LIVE = 2;
const MAX_FEATURED = 4;

/**
 * What the Studio hero rotates through: the titles being watched (and live channels from the
 * last day, in the order they were on), then Harbor's featured picks.
 */
export function buildStudioHeroSlides(
  cw: LibraryItem[],
  live: ChannelStat[],
  featured: Slide[],
): StudioHeroSlide[] {
  const watching: Array<{ at: number; slide: StudioHeroSlide }> = [];
  for (const item of cw) {
    if (watching.length >= MAX_CW) break;
    if (item.caughtUp || item.waitingForAir) continue;
    if (!item.background && !item.poster) continue;
    watching.push({ at: cwPlaybackAt(item), slide: { kind: "cw", key: `cw:${item._id}`, item } });
  }
  for (const stat of live.slice(0, MAX_LIVE)) {
    watching.push({ at: stat.lastAt, slide: { kind: "live", key: `live:${stat.id}`, stat } });
  }
  watching.sort((a, b) => b.at - a.at);
  const seen = new Set(cw.map((item) => item._id));
  const picks = featured
    .filter((slide) => !seen.has(slide.meta.id))
    .slice(0, MAX_FEATURED)
    .map<StudioHeroSlide>((slide) => ({ kind: "featured", key: `f:${slide.meta.id}`, slide }));
  return [...watching.map((entry) => entry.slide), ...picks];
}

/* ───────────── Art and text for a slide ───────────── */

type Details = {
  meta: Meta;
  /** Pictures to try, best first. */ art: string[];
  episodeTitle?: string;
};

const detailCache = new Map<string, Details>();
const detailInflight = new Map<string, Promise<Details>>();

function cwBaseMeta(item: LibraryItem): Meta {
  return {
    id: item._id,
    type: libraryMetaType(item.type),
    name: item.name,
    poster: item.poster,
    background: item.background,
  };
}

function cwEpisode(item: LibraryItem): { season: number; episode: number } | null {
  if (item.type !== "series" || isAnimeCwItem(item)) return null;
  const coords = resolvedEpisodeCoords(item);
  return coords && coords.episode > 0 ? coords : null;
}

function baseDetails(slide: StudioHeroSlide): Details | null {
  if (slide.kind === "live") return null;
  if (slide.kind === "featured") {
    const meta = slide.slide.meta;
    return { meta, art: wideOf(meta) };
  }
  const meta = cwBaseMeta(slide.item);
  return { meta, art: wideOf(meta) };
}

const wideOf = (meta: Meta): string[] => (meta.background ? [meta.background] : []);

/** One picture of the slide for the small tiles and the page's colours; a poster will do there. */
function slidePicture(slide: StudioHeroSlide): string | undefined {
  const base = baseDetails(slide);
  const url = titleArt(base?.meta.id, "backdrop") ?? base?.art[0] ?? base?.meta.poster;
  return url && bannerArt(url, "w1280");
}

function loadDetails(
  slide: StudioHeroSlide,
  authKey: string | null,
  tmdbKey: string,
): Promise<Details> | null {
  if (slide.kind !== "cw") return null;
  const key = `${slide.key}|${slide.item.state?.video_id ?? ""}`;
  const pending = detailInflight.get(key);
  if (pending) return pending;
  const base = baseDetails(slide)!;
  const ep = cwEpisode(slide.item);
  const type = slide.item.type === "series" ? "series" : "movie";
  const loading = resolveMeta(authKey, type, slide.item._id).catch(() => null);
  const promise = Promise.all([loading, wideArt(tmdbKey, base.meta, loading)])
    .then(([full, art]) => {
      const video = ep
        ? full?.videos?.find(
            (v) => v.season === ep.season && (v.episode ?? v.number) === ep.episode,
          )
        : undefined;
      const details: Details = {
        meta: full ? { ...full, id: base.meta.id, type: base.meta.type } : base.meta,
        art,
        episodeTitle: (video?.name ?? video?.title)?.trim() || undefined,
      };
      detailCache.set(key, details);
      return details;
    })
    .finally(() => detailInflight.delete(key));
  detailInflight.set(key, promise);
  return promise;
}

function useSlideDetails(slide: StudioHeroSlide, enabled: boolean): Details | null {
  const { authKey } = useAuth();
  const { tmdbKey } = useSettings().settings;
  const cacheKey = slide.kind === "cw" ? `${slide.key}|${slide.item.state?.video_id ?? ""}` : "";
  const [loaded, setLoaded] = useState<Details | null>(() => detailCache.get(cacheKey) ?? null);
  useEffect(() => {
    setLoaded(detailCache.get(cacheKey) ?? null);
    if (!enabled || detailCache.has(cacheKey)) return;
    let alive = true;
    void loadDetails(slide, authKey ?? null, tmdbKey)?.then((details) => {
      if (alive) setLoaded(details);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, enabled, authKey, tmdbKey]);
  return loaded ?? baseDetails(slide);
}

function useSlideLogo(meta: Meta | undefined, enabled: boolean): string | undefined {
  const { settings } = useSettings();
  const pinned = useTitleLogo(meta?.id);
  const [logo, setLogo] = useState<string | undefined>(() =>
    meta ? peekCachedLogo(settings.tmdbKey, meta, { original: true }) : undefined,
  );
  useEffect(() => {
    if (!meta) return;
    const seed = peekCachedLogo(settings.tmdbKey, meta, { original: true });
    setLogo(seed);
    if (seed || !enabled) return;
    let alive = true;
    resolveLogo(settings.tmdbKey, meta, { original: true })
      .then((found) => {
        if (alive) setLogo(found);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta?.id, meta?.logo, settings.tmdbKey, enabled]);
  return pinned ?? logo;
}

/* ───────────── The hero ───────────── */

export function StudioHero({
  slides,
  playTrailers,
  onDismissCw,
  children,
  page = "home",
  onSlide,
}: {
  slides: StudioHeroSlide[];
  playTrailers: boolean;
  /** The page it sits on; it only turns and paints the living art while that page is open. */
  page?: View;
  /** Told which slide is on show. */
  onSlide?: (index: number) => void;
  onDismissCw?: ContinueDismiss;
  /** Customize button and invitations placed over the hero. */
  children?: ReactNode;
}) {
  const t = useT();
  const reduce = useReducedMotion();
  const pageVisible = usePageVisible();
  const { view, meta: openDetail, player, picker } = useView();
  const { pickerOpen: choosingProfile } = useProfiles();
  const { settings } = useSettings();
  const size =
    page === "library"
      ? LIBRARY_BANNER
      : page === "home" && settings.heroFullStudio
        ? FULL_HOME_BANNER
        : BANNER;
  // These settings are about Home's banner; the same banner on another page stays as it is.
  const sound = page === "home" && playTrailers && settings.heroTrailerAudio;
  const shade = page === "home" ? settings.heroShadow / 100 : 1;
  useEffect(() => {
    if (page === "home") syncHeroMutedFromSetting(settings.heroTrailerAudio);
  }, [page, settings.heroTrailerAudio]);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [active, setActive] = useState(0);
  // Under reduced motion the slides wait for the user instead of turning on their own.
  const [paused, setPaused] = useState(reduce);
  useEffect(() => {
    if (reduce) setPaused(true);
  }, [reduce]);
  const [hovered, setHovered] = useState(false);
  const [inViewport, setInViewport] = useState(true);
  const count = slides.length;
  const index = count > 0 ? Math.min(active, count - 1) : 0;
  const current = slides[index];
  useTitleArtBook();
  const onScreen =
    pageVisible &&
    inViewport &&
    view === page &&
    !openDetail &&
    !player &&
    !picker &&
    !choosingProfile;

  useLivingArt(
    current ? slidePicture(current) : undefined,
    view === page && !openDetail && !player && !picker,
  );

  useEffect(() => {
    if (!root) return;
    return observe(root, setInViewport);
  }, [root]);

  // A slide that went away (dismissed, finished) must not leave the dots pointing past the end.
  useEffect(() => {
    if (active >= count && count > 0) setActive(count - 1);
  }, [active, count]);

  const tell = useRef(onSlide);
  tell.current = onSlide;
  useEffect(() => tell.current?.(index), [index]);

  const trailerSlide = playTrailers && current?.kind === "featured";
  useEffect(() => {
    if (count < 2 || paused || hovered || !onScreen) return;
    // With sound the banner stays on the title whose trailer it plays.
    if (sound && trailerSlide) return;
    const id = window.setTimeout(
      () => setActive((i) => (i + 1) % count),
      trailerSlide ? ROTATE_TRAILER_MS : ROTATE_MS,
    );
    return () => window.clearTimeout(id);
  }, [index, count, paused, hovered, onScreen, trailerSlide, sound]);

  if (!current)
    return (
      <section ref={setRoot} aria-hidden className={`relative ${size.height} w-full`}>
        <div
          className={`absolute inset-x-[var(--studio-home-x)] bottom-0 flex flex-col gap-4 ${size.under}`}
        >
          <div className="studio-skeleton h-4 w-44 rounded-full" />
          <div className="studio-skeleton h-16 w-72 rounded-[var(--studio-radius-md)]" />
          <div className="studio-skeleton h-11 w-40 rounded-full" />
        </div>
      </section>
    );

  const mosaic = slides
    .map(slidePicture)
    .filter((url): url is string => !!url)
    .slice(0, 8);

  return (
    <section
      ref={setRoot}
      data-studio-hero=""
      aria-roledescription="carousel"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      className={`relative ${size.height} w-full overflow-hidden`}
    >
      <div className="studio-hero-stage absolute inset-0">
        {slides.map((slide, i) => {
          const near =
            i === index || i === (index + 1) % count || i === (index - 1 + count) % count;
          return (
            <HeroBackdrop
              key={slide.key}
              slide={slide}
              active={i === index}
              load={near}
              mosaic={mosaic}
              trailer={playTrailers && i === index && onScreen && slide.kind === "featured"}
              sound={sound}
              hero={root}
            />
          );
        })}
        <div
          data-hero-shadow=""
          className="pointer-events-none absolute inset-0"
          style={{ opacity: shade }}
        >
          <div className="absolute inset-0 bg-gradient-to-r from-canvas/75 via-canvas/20 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-canvas via-canvas/45 to-transparent" />
          <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-canvas/50 to-transparent" />
        </div>
      </div>

      <div className={`absolute inset-x-0 bottom-0 px-[var(--studio-home-x)] ${size.under}`}>
        {/* The other end of the banner holds Midwinter and Customize home. */}
        <div
          data-banner-words=""
          className={size !== LIBRARY_BANNER ? "max-w-[max(60%,640px)]" : "max-w-[60%]"}
        >
          <BannerSizes.Provider value={size}>
            <HeroContent key={current.key} slide={current} onDismissCw={onDismissCw} />
          </BannerSizes.Provider>
        </div>
      </div>
      {count > 1 && (
        <div className={size.dots}>
          <div className="pointer-events-auto flex items-center gap-3">
            <div data-banner-words="" className="shm-hero-dots flex items-center gap-1.5" role="tablist">
              {slides.map((slide, i) => (
                <button
                  key={slide.key}
                  type="button"
                  role="tab"
                  aria-selected={i === index}
                  aria-label={t("Slide {n}", { n: i + 1 })}
                  data-active={i === index ? "" : undefined}
                  onClick={() => setActive(i)}
                  className={`shm-hero-dot rounded-full ${i === index ? "bg-white" : "bg-white/35 hover:bg-white/60"}`}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPaused((v) => !v)}
              aria-label={paused ? t("studioHome.playSlideshow") : t("studioHome.pauseSlideshow")}
              title={paused ? t("studioHome.playSlideshow") : t("studioHome.pauseSlideshow")}
              className="grid h-7 w-7 place-items-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              {paused ? (
                <Play size={11} className="ms-px" />
              ) : (
                <Pause size={11} fill="currentColor" strokeWidth={0} />
              )}
            </button>
          </div>
        </div>
      )}
      {children}
    </section>
  );
}

/* ───────────── Backdrop layer ───────────── */

function HeroBackdrop({
  slide,
  active,
  load,
  mosaic,
  trailer,
  sound,
  hero,
}: {
  slide: StudioHeroSlide;
  active: boolean;
  load: boolean;
  mosaic: string[];
  trailer: boolean;
  sound: boolean;
  hero: HTMLElement | null;
}) {
  const details = useSlideDetails(slide, load);
  const size = useBannerBackdropSize(useSettings().settings.heroFullQuality);
  // Pictures that did not load, and pictures too small or too upright to fill the banner.
  const [failed, setFailed] = useState<string[]>([]);
  const [small, setSmall] = useState<string[]>([]);
  // The last picture that loaded and was wide enough. It stays until a better one is ready.
  const [sharp, setSharp] = useState<string | null>(null);
  const saved =
    slide.kind === "cw" ? slide.item : slide.kind === "featured" ? slide.slide.meta : null;
  const poster = saved?.poster;
  const own = useTitleArt(
    slide.kind === "live" ? undefined : baseDetails(slide)?.meta.id,
    "backdrop",
  );
  const chosen = own && bannerArt(own, size);
  const pictures = [own, ...(details?.art ?? []), saved?.background];
  const usable = bannerCandidates(pictures, poster, size, failed);
  const next = usable.find((url) => !small.includes(url));
  // Until then, and with nothing wide at all, the small picture is a soft wash of colour, as on
  // Discover.
  const soft =
    poster && usable.includes(poster) ? poster : usable.find((url) => small.includes(url));
  const measure = async (img: HTMLImageElement, url: string) => {
    // A picture somebody chose is shown, also when it is a small copy from another device.
    if (url !== chosen && tooSmallForBanner(img.naturalWidth, img.naturalHeight))
      return setSmall((urls) => [...urls, url]);
    // Ready to paint, so the soft one does not leave a gap behind.
    await img.decode?.().catch(() => {});
    setSharp(url);
  };
  return (
    <div
      className="shm-hero-layer pointer-events-none absolute inset-0"
      data-active={active ? "" : undefined}
      aria-hidden
    >
      {slide.kind === "live" ? (
        <LiveMosaic urls={mosaic} />
      ) : (
        load && (
          <>
            {!sharp && soft && (
              <img
                key="soft"
                src={soft}
                alt=""
                decoding="async"
                draggable={false}
                onError={() => setFailed((urls) => [...urls, soft])}
                data-soft=""
                className="shm-hero-art absolute -inset-[5%] h-[110%] w-[110%] object-cover object-[center_20%] opacity-60 blur-2xl"
              />
            )}
            {[...new Set([sharp, next])].map(
              (url) =>
                url && (
                  <img
                    key={url}
                    src={url}
                    alt=""
                    decoding="async"
                    draggable={false}
                    onLoad={(e) => void measure(e.currentTarget, url)}
                    onError={() => setFailed((urls) => [...urls, url])}
                    data-loading={url === sharp ? undefined : ""}
                    className={`shm-hero-art absolute inset-0 h-full w-full object-cover object-[center_20%] ${
                      url === sharp ? "" : "opacity-0"
                    }`}
                  />
                ),
            )}
          </>
        )
      )}
      {trailer && slide.kind === "featured" && (
        <HeroTrailer meta={slide.slide.meta} sound={sound} hero={hero} />
      )}
    </div>
  );
}

function LiveMosaic({ urls }: { urls: string[] }) {
  const tiles = urls.length > 0 ? [...urls, ...urls, ...urls].slice(0, 8) : [];
  return (
    <div className="shm-hero-mosaic absolute inset-y-6 end-0 start-[38%] grid grid-cols-4 grid-rows-2 gap-3 opacity-35">
      {tiles.map((url, i) => (
        <div key={i} className="overflow-hidden rounded-[var(--studio-radius-md)] bg-elevated">
          <img src={url} alt="" draggable={false} className="h-full w-full object-cover" />
        </div>
      ))}
    </div>
  );
}

/** How much of the banner is on screen, so the sound fades as it is scrolled away. */
function useShownShare(el: HTMLElement | null, enabled: boolean): number {
  const [share, setShare] = useState(1);
  useEffect(() => {
    if (!enabled || !el) return;
    const watch = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setShare(entry.intersectionRatio);
      },
      { threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1] },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [el, enabled]);
  return enabled ? share : 1;
}

/**
 * A featured title's trailer, after a moment on the slide. Muted and over and over, or with
 * "Home hero audio" once and with sound: then a button in the banner's corner mutes and replays.
 */
function HeroTrailer({
  meta,
  sound,
  hero,
}: {
  meta: Meta;
  sound: boolean;
  hero: HTMLElement | null;
}) {
  const { settings } = useSettings();
  const t = useT();
  const muted = useSyncExternalStore(subscribeHeroMuted, getHeroMuted);
  const [seen, setSeen] = useState(() => getHeroEnded(meta.id));
  const ended = sound && seen;
  const share = useShownShare(hero, sound);
  const quality = resolveTrailerQuality(settings.autoplayTrailerQuality);
  const [info, setInfo] = useState<TrailerInfo | null>(null);
  const [lingered, setLingered] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setLingered(true), TRAILER_LINGER_MS);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => {
    let alive = true;
    resolveTrailerCandidates(meta, settings.tmdbKey)
      .then((ids) => (ids.length > 0 ? fetchFirstTrailer(ids, quality, () => alive) : null))
      .then((found) => {
        if (alive && found) setInfo(found);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [meta, settings.tmdbKey, quality]);
  const { slot, video, ready } = useTrailerVideo({
    src: info ? trailerSrc(info) : null,
    active: !!info,
    playing: !!info && lingered && !ended,
    muted: muted || !sound,
    volume: sound && !muted ? Math.max(0, Math.min(1, (share - 0.2) / 0.7)) : 0,
    onAutoplayMuted: () => setHeroMuted(true),
    className:
      "absolute left-1/2 top-1/2 h-[112%] w-[112%] -translate-x-1/2 -translate-y-1/2 object-cover",
    loop: !sound,
    onEnded: () => {
      if (!sound) return;
      setSeen(true);
      setHeroEnded(meta.id, true);
    },
  });
  const press = () => {
    if (!ended) return setHeroMuted(!muted);
    if (video.current) video.current.currentTime = 0;
    setSeen(false);
    setHeroEnded(meta.id, false);
  };
  const label = ended ? t("Replay") : muted ? t("Unmute") : t("Mute");
  const Icon = ended ? RotateCcw : muted ? VolumeX : Volume2;
  return (
    <>
      <div
        className="absolute inset-0 overflow-hidden transition-opacity duration-700"
        style={{ opacity: ready && lingered && !ended ? 1 : 0 }}
      >
        <div ref={slot} className="absolute inset-0" />
      </div>
      {sound &&
        hero &&
        ready &&
        lingered &&
        createPortal(
          <button
            type="button"
            onClick={press}
            aria-label={label}
            title={label}
            className="absolute end-[var(--studio-home-x)] top-20 z-20 grid h-10 w-10 place-items-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            <Icon size={17} />
          </button>,
          hero,
        )}
    </>
  );
}

/* ───────────── Text and actions ───────────── */

const rise = (i: number): CSSProperties => ({ "--i": i }) as CSSProperties;

function HeroContent({
  slide,
  onDismissCw,
}: {
  slide: StudioHeroSlide;
  onDismissCw?: ContinueDismiss;
}) {
  if (slide.kind === "live") return <LiveContent stat={slide.stat} />;
  if (slide.kind === "cw") return <WatchingContent item={slide.item} onDismissCw={onDismissCw} />;
  return <FeaturedContent slide={slide.slide} />;
}

function Breadcrumb({ parts }: { parts: string[] }) {
  return (
    <p
      className="shm-hero-rise flex min-w-0 items-center gap-2 text-[12.5px] leading-5 text-ink-muted"
      style={rise(0)}
    >
      {parts.map((part, i) => (
        <span key={i} className="flex min-w-0 items-center gap-2">
          {i > 0 && <span className="text-ink-subtle">/</span>}
          <span className="truncate">{part}</span>
        </span>
      ))}
    </p>
  );
}

function TitleArt({ title, logo }: { title: string; logo?: string }) {
  const size = useContext(BannerSizes);
  const [broken, setBroken] = useState<string | null>(null);
  const showLogo = logo && logo !== broken;
  return (
    <div className={`shm-hero-rise ${size.plate}`} style={rise(1)}>
      {showLogo ? (
        <img
          src={logo}
          alt={title}
          draggable={false}
          onError={() => setBroken(logo)}
          className={`${size.logo} drop-shadow-[0_4px_18px_rgba(0,0,0,0.45)]`}
        />
      ) : (
        <h2 className={`${size.title} ${size.tails} text-ink`}>{title}</h2>
      )}
    </div>
  );
}

function InfoButton({ label, onClick }: { label: string; onClick: () => void }) {
  const size = useContext(BannerSizes);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`grid shrink-0 place-items-center rounded-full bg-white/15 text-white backdrop-blur-md transition-colors hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${
        size !== LIBRARY_BANNER ? "h-12 w-12" : "h-9 w-9"
      }`}
    >
      <Info size={17} strokeWidth={2} aria-hidden />
    </button>
  );
}

function WatchingContent({
  item,
  onDismissCw,
}: {
  item: LibraryItem;
  onDismissCw?: ContinueDismiss;
}) {
  const t = useT();
  const size = useContext(BannerSizes);
  const { openMeta, openPicker } = useView();
  const details = useSlideDetails({ kind: "cw", key: `cw:${item._id}`, item }, true);
  const meta = details?.meta ?? cwBaseMeta(item);
  const logo = useSlideLogo(meta, true);
  const ep = cwEpisode(item);
  const dur = item.state?.duration ?? 0;
  const off = item.state?.timeOffset ?? 0;
  const progress = !item.upNext && dur > 0 ? Math.min(1, off / dur) : 0;
  const parts = [t("Continue Watching")];
  if (ep) parts.push(t("studioHome.seasonEpisode", { season: ep.season, episode: ep.episode }));
  const episode = ep ? { season: ep.season, episode: ep.episode } : undefined;
  const play = () => {
    const commands = cwCommandsFor(item._id);
    if (commands) void commands.play().catch(() => {});
    else openPicker(meta, episode, { autoPlay: true, resume: true });
  };
  const choose = () => {
    const commands = cwCommandsFor(item._id);
    if (commands) void commands.chooseSource().catch(() => {});
    else openPicker(meta, episode);
  };
  const menu = useCardMenu();
  const details$ = () => openMeta(meta, episode ? { episodeHint: episode } : undefined);
  return (
    <div
      className={`min-w-0 ${size.column}`}
      onContextMenu={menu({ kind: "meta", meta, openDetails: details$ })}
    >
      <Breadcrumb parts={parts} />
      <TitleArt title={item.name} logo={logo} />
      {/* Both lines keep their place while the details load, and without any. */}
      <p className={`shm-hero-rise truncate ${size.meta} text-ink/85`} style={rise(2)}>
        {details?.episodeTitle ??
          [meta.releaseInfo?.trim(), ...(meta.genres ?? []).slice(0, 3)]
            .filter(Boolean)
            .join(" · ")}
      </p>
      <p className={`shm-hero-rise ${size.about} text-ink/75`} style={rise(3)}>
        {meta.description?.trim()}
      </p>
      <div className={`shm-hero-rise relative ${size.buttons} ${size !== LIBRARY_BANNER ? "[&_button]:h-12" : ""}`} style={rise(4)}>
        {progress > 0 && (
          <div className="absolute -top-4 start-0 h-1 w-[min(422px,36vw)] max-w-full overflow-hidden rounded-full bg-white/25">
            <div className="h-full rounded-full bg-white" style={{ width: `${progress * 100}%` }} />
          </div>
        )}
        <SplitButton
          label={item.upNext ? t("Play") : t("Resume")}
          icon={<Play size={16} />}
          onClick={play}
          menuWidth={292}
          menu={(close) => (
            <>
              <MenuItem
                icon={<ListVideo size={16} />}
                label={t("Choose another source")}
                onSelect={() => {
                  close();
                  choose();
                }}
              />
              <MenuItem
                icon={<Info size={16} />}
                label={t("Open details")}
                onSelect={() => {
                  close();
                  details$();
                }}
              />
              {onDismissCw && (
                <>
                  <MenuSeparator />
                  <MenuItem
                    icon={<X size={16} />}
                    label={t("Remove from Continue Watching")}
                    onSelect={() => {
                      close();
                      void Promise.resolve(onDismissCw(item)).catch(() => {});
                    }}
                  />
                </>
              )}
            </>
          )}
        />
        <InfoButton label={t("Open details")} onClick={details$} />
      </div>
    </div>
  );
}

function FeaturedContent({ slide }: { slide: Slide }) {
  const t = useT();
  const size = useContext(BannerSizes);
  const { openMeta } = useView();
  const menu = useCardMenu();
  const meta = slide.meta;
  const logo = useSlideLogo(meta, true);
  const inWatchlist = useInWatchlist(meta.id);
  const open = () => openMeta({ ...meta, logo: logo ?? meta.logo });
  const parts = slide.rank
    ? [
        t("#{position} in {label} Today", {
          position: slide.rank.position,
          label: t(slide.rank.label),
        }),
      ]
    : [];
  const year = meta.releaseInfo?.trim();
  const about = meta.description?.trim();
  return (
    <div
      className={`min-w-0 ${size.column}`}
      onContextMenu={menu({ kind: "meta", meta, openDetails: open })}
    >
      {parts.length > 0 && <Breadcrumb parts={parts} />}
      <TitleArt title={meta.name} logo={logo} />
      <p className={`shm-hero-rise truncate ${size.meta} text-ink/85`} style={rise(2)}>
        {[year, ...(meta.genres ?? []).slice(0, 3)].filter(Boolean).join(" · ")}
      </p>
      <p className={`shm-hero-rise ${size.about} text-ink/75`} style={rise(3)}>
        {about}
      </p>
      <div className={`shm-hero-rise ${size.buttons} ${size !== LIBRARY_BANNER ? "[&_button]:h-12" : ""}`} style={rise(4)}>
        <SplitButton
          label={t("Play")}
          icon={<Play size={16} />}
          onClick={open}
          menu={(close) => (
            <>
              <MenuItem
                icon={<Info size={16} />}
                label={t("More info")}
                onSelect={() => {
                  close();
                  open();
                }}
              />
            </>
          )}
        />
        {/* Save sits beside Play, as on a title page. */}
        <button
          type="button"
          data-hero-save=""
          aria-pressed={inWatchlist}
          onClick={() =>
            toggleWatchlist({
              id: meta.id,
              type: meta.type,
              name: meta.name,
              poster: meta.poster,
              addonOrigin: meta.addonOrigin,
              videos: meta.videos,
            })
          }
          className={buttonClass("secondary", "lg")}
        >
          {inWatchlist ? (
            <Check size={17} strokeWidth={2.4} aria-hidden />
          ) : (
            <ListPlus size={17} strokeWidth={2.1} aria-hidden />
          )}
          {inWatchlist ? t("In library") : t("Save to library")}
        </button>
        <InfoButton label={t("More info")} onClick={open} />
      </div>
    </div>
  );
}

function LiveContent({ stat }: { stat: ChannelStat }) {
  const t = useT();
  const size = useContext(BannerSizes);
  const lang = useUiLanguage();
  const { openPlayer } = useView();
  const [broken, setBroken] = useState(false);
  const ago = useMemo(() => relativeAgo(stat.lastAt, lang), [stat.lastAt, lang]);
  return (
    <div className={`min-w-0 ${size.column}`}>
      <Breadcrumb parts={[t("Continue Watching")]} />
      <div className="shm-hero-rise flex min-h-[120px] items-end gap-4" style={rise(1)}>
        <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-[var(--studio-radius-md)] bg-raised text-[17px] font-semibold text-ink">
          {stat.logo && !broken ? (
            <img
              src={stat.logo}
              alt=""
              draggable={false}
              onError={() => setBroken(true)}
              className="h-full w-full object-contain p-1.5"
            />
          ) : (
            channelInitials(stat.name)
          )}
        </span>
        <h2 className="line-clamp-2 text-[36px] font-semibold leading-[1.1] tracking-tight text-ink">
          {stat.name}
        </h2>
      </div>
      <p
        className={`shm-hero-rise flex items-center gap-2 truncate ${size.meta} text-ink/85`}
        style={rise(2)}
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" aria-hidden />
        {t("studioHome.liveWatched", { ago })}
      </p>
      <div className={size.about} aria-hidden />
      <div className={`shm-hero-rise ${size.buttons} ${size !== LIBRARY_BANNER ? "[&_button]:h-12" : ""}`} style={rise(3)}>
        <button
          type="button"
          onClick={() => playLiveStat(stat, openPlayer)}
          className="inline-flex h-11 items-center rounded-full bg-[var(--studio-primary-bg)] px-6 text-[14.5px] font-medium text-[var(--studio-primary-ink)] transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas motion-reduce:active:scale-100"
        >
          {t("Watch")}
        </button>
      </div>
    </div>
  );
}

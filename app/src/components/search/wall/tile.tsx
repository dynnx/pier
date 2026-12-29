import { Check, ListPlus } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { AwardChips } from "@/components/award-chips";
import { CoverImg } from "@/components/cover-img";
import { Play } from "@/components/icons/play-filled";
import { usePosterChain } from "@/components/poster";
import { narrowMediaType, type Meta } from "@/lib/cinemeta";
import { useContextMenu } from "@/lib/context-menu";
import { useT } from "@/lib/i18n";
import { sizeImageUrl } from "@/lib/img-size";
import type { Box } from "@/lib/search-wall";
import { lastPlayedEpisode } from "@/lib/resume";
import { useSettings } from "@/lib/settings";
import { smartPlayEpisode } from "@/lib/smart-play";
import { useLocalizedOverview } from "@/lib/use-localized-overview";
import { useView } from "@/lib/view";
import { toggleWatchlist, useInWatchlist } from "@/lib/watchlist";
import { cwCommandsFor } from "@/views/home/studio/cw-commands";
import { useKnownTitles } from "./known-titles";
import type { ResultTile } from "./result-tiles";

/**
 * The picture again, soft and dark, for the room a tile has beside it. Drawn once from the loaded
 * picture: very small and up again in steps, so nothing is blurred while the page moves.
 */
function drawSoft(canvas: HTMLCanvasElement | null, img: HTMLImageElement) {
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  let from: CanvasImageSource = img;
  for (const width of [48, 24, 10, 24, 48]) {
    const step: HTMLCanvasElement = width === 48 && from !== img ? canvas : document.createElement("canvas");
    step.width = width;
    step.height = width * 1.5;
    const on = step.getContext("2d");
    if (!on) return;
    on.imageSmoothingQuality = "high";
    on.drawImage(from, 0, 0, step.width, step.height);
    from = step;
  }
  ctx.fillStyle = "rgb(0 0 0 / 0.45)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  canvas.dataset.shown = "true";
}

/** A picture that fades in, and nothing at all when it is missing or fails. */
export function Picture({
  src,
  width,
  logo,
  soft,
  onMissing,
}: {
  src?: string;
  width: number;
  logo?: boolean;
  /** The tile is larger than the picture: a soft copy fills the rest. */
  soft?: boolean;
  onMissing?: () => void;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [loads, setLoads] = useState(0);
  // Also when the picture was there first and the tile grew later. A larger one loads again then.
  useEffect(() => {
    const img = canvas.current?.nextElementSibling as HTMLImageElement | null | undefined;
    if (soft && img?.complete && img.naturalWidth) drawSoft(canvas.current, img);
  }, [soft, src, loads]);
  if (!src || failed === src) return null;
  return (
    <>
      {soft && <canvas key={src} ref={canvas} aria-hidden="true" />}
      <CoverImg
        src={sizeImageUrl(src, Math.round(width * Math.min(2, window.devicePixelRatio || 1)))}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        data-logo={logo || undefined}
        data-shown={shown === src || undefined}
        onLoad={() => {
          setShown(src);
          setLoads((n) => n + 1);
        }}
        onError={() => {
          setFailed(src);
          onMissing?.();
        }}
      />
    </>
  );
}

/** What lies where a picture is missing: a deep colour, always the same one for a name. */
const TINTS = ["#5a3a34", "#4a4438", "#543646", "#3c4350", "#5e4a30", "#463a4c"];
export const tint = (name: string) =>
  TINTS[[...name].reduce((sum, letter) => sum + letter.codePointAt(0)!, 0) % TINTS.length];

/** A film's or show's poster, with the rating posters and languages chosen in Settings. */
function TitlePoster({ meta, width, soft }: { meta: Meta; width: number; soft?: boolean }) {
  const { settings } = useSettings();
  const chain = usePosterChain(
    settings.rpdbKey,
    meta.id,
    meta.poster,
    narrowMediaType(meta.type),
  );
  return <Picture src={chain.src ?? undefined} width={width} soft={soft} onMissing={chain.onError} />;
}

function Art({ one, width, wide, soft }: { one: ResultTile; width: number; wide: boolean; soft?: boolean }) {
  if (one.meta && !(wide && one.wide))
    return <TitlePoster meta={{ ...one.meta, poster: one.image }} width={width} soft={soft} />;
  return <Picture src={(wide && one.wide) || one.image} width={width} logo={one.logo} soft={soft} />;
}

/** For the best match that is not a film or show: no text is looked up for it. */
const NO_TITLE: Meta = { id: "", type: "movie", name: "" };

const place = (box: Box): CSSProperties => ({
  insetInlineStart: box.x,
  top: box.y,
  width: box.w,
  height: box.h,
});

export function Tile({ one, box, at }: { one: ResultTile; box: Box; at: number }) {
  const t = useT();
  const { open } = useContextMenu();
  const [first] = useState(at);
  const portrait = box.w > box.h * 1.2 && !one.wide && !one.logo && one.shape === "poster";
  const tall = !one.logo && box.h > box.w * 1.75;
  return (
    <button
      type="button"
      className="sw-tile"
      data-wall-tile={one.key}
      data-portrait={portrait || undefined}
      data-tall={tall || undefined}
      style={
        { ...place(box), "--at": Math.min(first, 14), "--tint": tint(one.name) } as CSSProperties
      }
      onClick={one.open}
      onContextMenu={one.menu ? (event) => open(event, one.menu!) : undefined}
    >
      <Art one={one} width={portrait ? box.h * 0.7 : box.w} wide={box.w > box.h} soft={portrait || tall} />
      <span className="sw-words">
        <b>{one.name}</b>
        {(one.line || one.live) && (
          <span>
            {one.live && <em>{t("Live")}</em>}
            {one.line}
          </span>
        )}
      </span>
    </button>
  );
}

/** The best match, large. Enter in the search field does what a click on it does. */
export function Hero({
  one,
  box,
  part,
  onHold,
  onPlay,
}: {
  one: ResultTile;
  box: Box;
  /** The collection this title belongs to. */
  part?: { name: string; onOpen: () => void };
  onHold: (held: boolean) => void;
  onPlay: () => void;
}) {
  const t = useT();
  const { open } = useContextMenu();
  const { openPicker } = useView();
  const { settings } = useSettings();
  const meta = one.meta;
  const saved = useInWatchlist(meta?.id, one.ids);
  const { offline } = useKnownTitles();
  const about = useLocalizedOverview((!offline && meta) || NO_TITLE);
  useEffect(() => () => onHold(false), [one.key]);
  const play = () => {
    if (!meta) return;
    onPlay();
    // How far they are can be kept under the other id.
    const ids = [meta.id, ...(one.ids ?? [])];
    const commands = ids.map(cwCommandsFor).find(Boolean);
    if (one.next || commands) {
      if (commands) void commands.play().catch(() => {});
      else openPicker(meta, one.next, { autoPlay: true, resume: true });
    } else {
      const seen = meta.type === "series" ? ids.find((id) => lastPlayedEpisode(id)) : undefined;
      const same = seen ? { ...meta, id: seen } : meta;
      openPicker(same, smartPlayEpisode(same), { autoPlay: settings.instantPlay });
    }
  };
  return (
    <section
      className="sw-tile sw-hero"
      data-wall-hero={one.key}
      data-portrait={!one.wide || undefined}
      style={{ ...place(box), "--tint": tint(one.name) } as CSSProperties}
      onPointerEnter={() => onHold(true)}
      onPointerLeave={() => onHold(false)}
      onFocus={() => onHold(true)}
      onBlur={() => onHold(false)}
      onContextMenu={one.menu ? (event) => open(event, one.menu!) : undefined}
    >
      <Art one={one} width={one.wide ? box.w : box.h * 0.7} wide soft={!one.wide && !one.logo} />
      <div className="sw-words">
        <h2>
          <button type="button" className="sw-hero-open" onClick={one.open}>
            {one.name}
          </button>
        </h2>
        {!!one.facts?.length && <p className="sw-facts">{one.facts.join(" · ")}</p>}
        {(about || one.overview) && <p className="sw-about">{about || one.overview}</p>}
        {meta && !offline && (
          <AwardChips
            meta={meta}
            imdbId={meta.id.startsWith("tt") ? meta.id : null}
            limit={3}
            size="sm"
          />
        )}
        {(meta || part) && (
          <div className="sw-actions">
            {meta && (
              <>
                <button type="button" className="sw-play" onClick={play}>
                  <Play size={16} className="fill-current" strokeWidth={0} />
                  {one.next ? t("Resume") : t("Play")}
                </button>
                <button
                  type="button"
                  className="sw-more"
                  aria-pressed={saved}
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
                >
                  {saved ? <Check size={17} strokeWidth={2.4} /> : <ListPlus size={17} />}
                  {saved ? t("In library") : t("Save to library")}
                </button>
              </>
            )}
            {part && (
              <button type="button" className="sw-more" onClick={part.onOpen}>
                {t("Part of {name}", { name: part.name })}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

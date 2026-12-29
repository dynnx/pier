import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { AddonCover } from "@/lib/addons-store/link-kind";
import { useT } from "@/lib/i18n";
import { colorsAsArt } from "@/lib/living-color";
import { useSessionState } from "@/lib/session-state";
import { coverLabel } from "../studio/words";
import { Art } from "./card";
import { GetButton } from "./get-button";
import { bannerStyle, Pic, useBadPictures, useKeptPicture } from "./pictures";
import { AddonIcon } from "./icon";
import { useLent } from "./living";
import { KindTabs } from "./kind-tabs";
import type { Slide } from "./slides";

/** A swipe shorter than this is a press that slipped. */
const SWIPE = 48;

/** Kinds without a drawing of their own, and the one that stands in for them. */
const STANDS_FOR: Partial<Record<AddonCover, AddonCover>> = {
  comics: "manga",
  sports: "live",
  sites: "video",
};

/** The kinds of add-ons, one after another. It waits while somebody is at it or can't see it. */
export function Banner({
  slides,
  kinds,
  kind,
  held,
  onInfo,
  onKind,
  onSection,
  onLink,
}: {
  slides: Slide[];
  /** The kinds with a tab of their own. */
  kinds: AddonCover[];
  /** The one that is open. The banner then stays at it. */
  kind: AddonCover | null;
  /** Something else has the attention: the panel, a dialog, another page. */
  held: boolean;
  onInfo: (key: string) => void;
  /** A tab. */
  onKind: (kind: AddonCover | null) => void;
  /** "See all" in the banner itself. */
  onSection: (cover: AddonCover) => void;
  onLink: () => void;
}) {
  const t = useT();
  const [kept, setAt] = useSessionState("addons.browse.slide", 0);
  const slideOf = (cover: AddonCover) =>
    slides.findIndex((slide) => slide.cover === (STANDS_FOR[cover] ?? cover));
  const at = kind ? Math.max(0, slideOf(kind)) : kept % slides.length;
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [seen, setSeen] = useState(true);
  const [awake, setAwake] = useState(() => !document.hidden);
  const wait = held || hover || focus || !seen || !awake;
  // Back under All it goes on from there.
  useEffect(() => {
    if (kind) setAt(at);
  }, [kind, at, setAt]);
  const go = (by: 1 | -1) => {
    if (kind) onKind(kinds[(kinds.indexOf(kind) + by + kinds.length) % kinds.length]!);
    else setAt((now) => (now + by + slides.length) % slides.length);
  };
  const turn = useRef(go);
  turn.current = go;

  useEffect(() => {
    const look = () => setAwake(!document.hidden);
    document.addEventListener("visibilitychange", look);
    const watch = new IntersectionObserver(([one]) => setSeen(one!.isIntersecting), {
      threshold: 0.4,
    });
    watch.observe(box.current!);
    return () => {
      document.removeEventListener("visibilitychange", look);
      watch.disconnect();
    };
  }, []);

  // Two fingers sideways turn it once, however long the glide after them lasts.
  useEffect(() => {
    const el = box.current!;
    let far = 0;
    let last = 0;
    let turned = false;
    const roll = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      if (event.timeStamp - last > 160) {
        far = 0;
        turned = false;
      }
      last = event.timeStamp;
      far += event.deltaX;
      if (turned || Math.abs(far) < SWIPE) return;
      turned = true;
      const rtl = getComputedStyle(el).direction === "rtl";
      turn.current(far > 0 !== rtl ? 1 : -1);
    };
    el.addEventListener("wheel", roll, { passive: false });
    return () => el.removeEventListener("wheel", roll);
  }, []);

  const from = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const lift = (event: React.PointerEvent) => {
    const start = from.current;
    from.current = null;
    if (!start) return;
    const x = event.clientX - start.x;
    if (Math.abs(x) < SWIPE || Math.abs(x) < Math.abs(event.clientY - start.y)) return;
    swiped.current = true;
    const rtl = getComputedStyle(box.current!).direction === "rtl";
    go(x < 0 !== rtl ? 1 : -1);
  };

  return (
    <section
      className="ab-feature"
      aria-label={t("Featured")}
      aria-roledescription="carousel"
      data-wait={wait || undefined}
      data-tv-nav-zone=""
      onPointerEnter={(event) => event.pointerType === "mouse" && setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocus={(event) => setFocus(event.target.matches(":focus-visible"))}
      onBlur={() => setFocus(false)}
    >
      <div
        ref={box}
        className="ab-banner"
        onPointerDown={(event) => {
          swiped.current = false;
          from.current = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
        }}
        onPointerUp={lift}
        onPointerCancel={() => (from.current = null)}
        // The press at the end of a swipe is not a press on the button under it.
        onClickCapture={(event) => {
          if (!swiped.current) return;
          swiped.current = false;
          event.preventDefault();
          event.stopPropagation();
        }}
        onDragStart={(event) => event.preventDefault()}
      >
        {slides.map((slide, n) => (
          <SlideView
            key={slide.id}
            slide={slide}
            on={n === at}
            open={kind !== null}
            onSection={onSection}
            onLink={onLink}
            onInfo={onInfo}
          />
        ))}
      </div>
      <div className="ab-banner-foot">
        <KindTabs
          kinds={kinds.map((id) => ({ id, label: coverLabel(t, id) }))}
          value={kind}
          onChange={onKind}
          allLine={
            <span className="ab-banner-line" aria-hidden>
              <b
                // Each picture has its own time.
                key={at}
                onAnimationEnd={() => {
                  if (!wait) go(1);
                }}
              />
            </span>
          }
        />
        <button
          type="button"
          className="ab-arrow"
          aria-label={t("common.previous")}
          onClick={() => go(-1)}
        >
          <ChevronLeft className="dir-icon" aria-hidden />
        </button>
        <button
          type="button"
          className="ab-arrow"
          aria-label={t("common.next")}
          onClick={() => go(1)}
        >
          <ChevronRight className="dir-icon" aria-hidden />
        </button>
      </div>
    </section>
  );
}

function SlideView({
  slide,
  on,
  open,
  onInfo,
  onSection,
  onLink,
}: {
  slide: Slide;
  on: boolean;
  /** Its kind is open under it already. */
  open: boolean;
  onInfo: (key: string) => void;
  onSection: (cover: AddonCover) => void;
  onLink: () => void;
}) {
  const t = useT();
  const { go, cover } = slide;
  const item = go.to === "add-on" ? go.thing.item! : null;
  const [bad, markBad] = useBadPictures();
  // Asked for once its turn comes, and there from then on.
  const [asked, setAsked] = useState(on);
  if (on && !asked) setAsked(true);
  const brand = slide.brand && !bad.has(slide.brand.banner.src) ? slide.brand : null;
  const ground = brand?.ground ?? slide.ground;
  const picture = useKeptPicture(on ? brand?.banner.src : undefined, 1280);
  const own = brand ? picture : (slide.covers?.[0] ?? slide.picture?.src);
  useLent(on ? (own ?? colorsAsArt(ground)) : undefined);
  const all = (
    <button
      type="button"
      className={item ? "ab-slide-more" : "ab-solid"}
      aria-label={`${t("See all")}, ${coverLabel(t, cover)}`}
      onClick={() => onSection(cover)}
    >
      {t("See all")}
    </button>
  );
  return (
    <div
      className="ab-slide"
      style={{ background: ground }}
      data-slide={slide.id}
      data-on={on || undefined}
      data-dark={(brand ? brand.dark : slide.dark) || undefined}
      data-far={(!brand && slide.far) || undefined}
      inert={!on}
    >
      {brand ? (
        <span className="ab-slide-side" aria-hidden>
          {asked && (
            <Pic
              src={brand.banner.src}
              width={1280}
              onBad={() => markBad(brand.banner.src)}
              style={bannerStyle(brand.banner)}
            />
          )}
        </span>
      ) : slide.covers ? (
        <span className="ab-slide-side ab-slide-covers" aria-hidden>
          {slide.covers.map((src) => (
            <img key={src} src={src} alt="" draggable={false} decoding="async" />
          ))}
        </span>
      ) : (
        slide.picture && (
          <Art picture={{ ...slide.picture, tone: ground }} className="ab-slide-art" />
        )
      )}
      <div className="ab-slide-text">
        {go.to === "add-on" && !brand && (
          <button
            type="button"
            className="ab-slide-icon"
            aria-label={item!.name}
            onClick={() => onInfo(go.thing.key)}
          >
            <AddonIcon name={item!.name} src={go.thing.mine?.icon ?? item!.icon} />
          </button>
        )}
        <h2>{slide.title}</h2>
        <p>{slide.text}</p>
        <div>
          {go.to === "add-on" ? (
            <>
              <GetButton thing={go.thing} big />
              {!open && all}
            </>
          ) : go.to === "section" && !open ? (
            all
          ) : (
            <button type="button" className="ab-solid" onClick={onLink}>
              {t("Add by link")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

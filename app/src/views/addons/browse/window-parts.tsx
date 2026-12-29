import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { appPictures, type AppPictures } from "@/lib/addons-store/app-shots";
import { markOf } from "@/lib/addons-store/browse";
import { picturesOf } from "@/lib/addons-store/brand-pictures";
import { prefersReducedMotion } from "@/components/studio";
import { useT } from "@/lib/i18n";
import { colorsAsArt } from "@/lib/living-color";
import { WindowColour } from "./living";
import { bannerStyle, Logo, Pic, useBadPictures, useKeptPicture, useLogoGround } from "./pictures";

/** The places in the bar for the icon and the main button, once those are scrolled out of sight. */
export const BarSlot = createContext<{
  icon: HTMLElement;
  main: HTMLElement;
} | null>(null);

/** What Apple's store shows of the app of the service this add-on is about. */
function useAppPictures(app: number | undefined): AppPictures | null {
  const [got, setGot] = useState<{ app: number; pictures: AppPictures } | null>(null);
  useEffect(() => {
    if (!app) return;
    let alive = true;
    appPictures(app).then(
      (pictures) => alive && setGot({ app, pictures }),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [app]);
  return got && got.app === app ? got.pictures : null;
}

/**
 * The top of an add-on's page: its wide picture and nothing on it, then the logo, the name and
 * the one button that matters. Without a wide picture it starts with the logo, a little larger. One
 * that doesn't come leaves its place to the logo, so nothing jumps.
 */
export function PageTop({
  name,
  logo,
  background,
  by,
  state,
  line,
  main,
  bar,
  menu,
  links,
  problem,
  facts,
}: {
  name: string;
  logo?: string | null;
  /** The add-on's own wide picture, when it names one. */
  background?: string | null;
  by?: ReactNode;
  /** Said beside the maker when the main button says something else. */
  state?: string | null;
  line?: ReactNode;
  main: ReactNode;
  /** The main button again, small, for the bar. */
  bar?: ReactNode;
  menu?: ReactNode;
  links?: ReactNode;
  problem?: ReactNode;
  facts: [label: string, value: ReactNode][];
}) {
  const slot = useContext(BarSlot);
  const [bad, markBad] = useBadPictures();
  const pictures = picturesOf({ name, background, logo });
  const { banner, brand } = pictures;
  const app = useAppPictures(brand?.app);
  const logos = [...pictures.logos, ...(app?.logo && !brand?.logo ? [app.logo] : [])];
  const shown = logos.find((one) => !bad.has(one));
  const wide = banner && !bad.has(banner.src) ? banner : null;
  const known = shown === pictures.logos[0] ? pictures.ground : undefined;
  const read = useLogoGround(wide ? undefined : shown, known);
  const own = shown ? read : markOf(name).ground;
  const ground = (wide ? wide.ground : own) || undefined;
  const picture = useKeptPicture(wide?.src, 1600);
  const icon = <Logo name={name} logos={logos} bad={bad} onBad={markBad} />;
  return (
    <>
      <WindowColour art={picture ?? (ground ? colorsAsArt(ground) : undefined)} />
      <header>
        {banner && (
          <div className="ab-wide" style={ground ? { background: ground } : undefined} aria-hidden>
            {wide ? (
              <Pic
                key={wide.src}
                src={wide.src}
                width={1600}
                onBad={() => markBad(wide.src)}
                style={bannerStyle(wide)}
              />
            ) : (
              icon
            )}
          </div>
        )}
        {slot && createPortal(icon, slot.icon)}
        {slot && bar && createPortal(bar, slot.main)}
        <div className="ab-top" data-first={!banner || undefined}>
          {(wide || !banner) && icon}
          <div className="ab-top-words">
            <h2 dir="auto">{name}</h2>
            {(by || state) && (
              <p className="ab-top-by">
                {by}
                {state && (
                  <span>
                    <Check aria-hidden />
                    {state}
                  </span>
                )}
              </p>
            )}
            {line && (
              <p className="ab-top-line" dir="auto">
                {line}
              </p>
            )}
          </div>
          <div className="ab-top-acts" data-tv-nav-zone="">
            {main}
            {menu}
          </div>
        </div>
        {links && (
          <div className="ab-links" data-tv-nav-zone="">
            {links}
          </div>
        )}
        {problem && (
          <p className="ab-problem" role="alert">
            {problem}
          </p>
        )}
        <dl className="ab-facts">
          {facts
            .filter(([, value]) => !!value)
            .map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <bdi>{value}</bdi>
                </dd>
              </div>
            ))}
        </dl>
      </header>
      {brand && app && app.shots.length > 0 && <Shots of={brand.name} pictures={app} />}
    </>
  );
}

function Shots({ of, pictures }: { of: string; pictures: AppPictures }) {
  const t = useT();
  const [bad, markBad] = useBadPictures();
  const good = pictures.shots.filter((shot) => !bad.has(shot.src));
  if (!good.length) return null;
  return (
    <Strip title={t("From {site}’s own app", { site: of })} className="ab-shots">
      {good.map((shot) => (
        <li key={shot.src} style={{ aspectRatio: shot.ratio }}>
          <Pic src={shot.src} width={800} onBad={() => markBad(shot.src)} />
        </li>
      ))}
    </Strip>
  );
}

/** Pictures side by side, for the finger, the wheel and two arrows. */
export function Strip({
  title,
  className,
  children,
}: {
  title: string;
  className: string;
  children: ReactNode;
}) {
  const t = useT();
  const strip = useRef<HTMLUListElement>(null);
  const by = (way: 1 | -1) => {
    const el = strip.current!;
    const start = getComputedStyle(el).direction === "rtl" ? -1 : 1;
    el.scrollBy({
      left: way * start * el.clientWidth * 0.8,
      behavior: prefersReducedMotion() ? "instant" : "smooth",
    });
  };
  return (
    <section className="ab-rows">
      <div className="ab-strip-head">
        <h3>{title}</h3>
        <span>
          <button type="button" aria-label={t("Back")} onClick={() => by(-1)}>
            <ChevronLeft className="dir-icon" aria-hidden />
          </button>
          <button type="button" aria-label={t("More")} onClick={() => by(1)}>
            <ChevronRight className="dir-icon" aria-hidden />
          </button>
        </span>
      </div>
      {/* For the eye only: they say nothing a name or a row doesn't. */}
      <ul ref={strip} className={`ab-strip ${className}`} aria-hidden>
        {children}
      </ul>
    </section>
  );
}

/** Plain rows under a heading: what it is on the left, how it stands on the right. */
export function Rows({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="ab-rows">
      <h3>{title}</h3>
      <dl>{children}</dl>
    </section>
  );
}

export function Row({
  name,
  children,
  action,
}: {
  name: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div>
      <dt>{name}</dt>
      <dd dir="auto">{children}</dd>
      {action && <div className="ab-row-action">{action}</div>}
    </div>
  );
}

/** Copies, and says so on the button itself. */
export function CopyLink({ text, label }: { text: string; label: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => setCopied(true),
          () => {},
        )
      }
    >
      <span role="status">{copied ? t("Link copied") : label}</span>
    </button>
  );
}

export type Removal = { armed: boolean; busy: boolean; press: () => void };

export function RemoveButton({ name, removal }: { name: string; removal: Removal }) {
  const t = useT();
  return (
    <button
      type="button"
      className="ab-remove"
      disabled={removal.busy}
      aria-label={removal.armed ? undefined : t("Remove {name}", { name })}
      onClick={removal.press}
    >
      {removal.armed ? t("Press again to remove") : t("Remove")}
    </button>
  );
}

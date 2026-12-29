import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { markOf } from "@/lib/addons-store/browse";
import { picturesOf, type AddonPictures } from "@/lib/addons-store/brand-pictures";
import { bannerStyle, Logo, Pic, useBadPictures, useLogoGround } from "./pictures";

const seers = new WeakMap<Element, () => void>();
let watch: IntersectionObserver | null = null;

/** True from the moment it is about to come into sight: a list of hundreds asks for what is seen. */
export function useNear(ref: RefObject<Element | null>): boolean {
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    watch ??= new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) if (isIntersecting) seers.get(target)?.();
      },
      { rootMargin: "300px" },
    );
    seers.set(el, () => setNear(true));
    watch.observe(el);
    return () => {
      seers.delete(el);
      watch!.unobserve(el);
    };
  }, [ref, near]);
  return near;
}

export type TileLook = {
  pictures: AddonPictures;
  bad: ReadonlySet<string>;
  markBad: (src: string) => void;
  logo?: string;
  /** What the picture stands on. */
  ground: string;
};

/** For logos whose own colour isn't known, or that have none. */
const PLAIN = "#24262b";

/** What a tile shows of an add-on now, by what has come and what hasn't. */
export function useTileLook(
  one: { name: string; background?: string | null; logo?: string | null },
  near: boolean,
): TileLook {
  const [bad, markBad] = useBadPictures();
  const pictures = picturesOf(one);
  const banner = pictures.banner && !bad.has(pictures.banner.src) ? pictures.banner : undefined;
  const logo = pictures.logos.find((src) => !bad.has(src));
  const known = logo === pictures.logos[0] ? pictures.ground : undefined;
  const read = useLogoGround(near && !banner ? logo : undefined, known);
  const ground = banner ? banner.ground : logo ? read : markOf(one.name).ground;
  return {
    pictures: { ...pictures, banner },
    bad,
    markBad,
    logo,
    ground: ground || PLAIN,
  };
}

/** Its wide picture, or its logo large on its own colour, or Pier's mark on that of the mark. */
export function TilePicture({ name, look, near }: { name: string; look: TileLook; near: boolean }) {
  const { pictures, bad, markBad, logo, ground } = look;
  const { banner } = pictures;
  const icon = (near || !logo) && (
    <Logo name={name} logos={pictures.logos} bad={bad} onBad={markBad} />
  );
  return (
    <span className="ab-card-art" style={{ background: ground }} aria-hidden>
      {banner && near && (
        <Pic
          key={banner.src}
          src={banner.src}
          width={640}
          onBad={() => markBad(banner.src)}
          style={bannerStyle(banner)}
        />
      )}
      {banner ? !banner.signed && logo && <i data-corner="">{icon}</i> : icon}
    </span>
  );
}

/** The logos of some add-ons side by side. One that doesn't come leaves its place to the next. */
export function LogoWall({
  logos,
  most,
  instead = null,
}: {
  logos: { name: string; background?: string | null; logo?: string | null }[];
  most: number;
  /** What stands there while no logo is known. */
  instead?: ReactNode;
}) {
  const [bad, markBad] = useBadPictures();
  const shown = [
    ...new Set(
      logos
        .map((one) => picturesOf(one).logos.find((src) => !bad.has(src)))
        .filter((src): src is string => !!src),
    ),
  ].slice(0, most);
  if (!shown.length) return instead;
  return (
    <span className="ab-wall" aria-hidden>
      {shown.map((src) => (
        <span key={src} className="ab-icon">
          <Pic src={src} width={256} onBad={() => markBad(src)} />
        </span>
      ))}
    </span>
  );
}

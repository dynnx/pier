import { useEffect, useState, type CSSProperties } from "react";
import type { Banner } from "@/lib/addons-store/brand-pictures";
import { markOf } from "@/lib/addons-store/browse";
import { useProxiedImageSrc } from "@/lib/remote-image-proxy";

/**
 * A picture from somewhere else, kept on this device once it was here: it still shows without a
 * connection. Too large or not a picture means it doesn't load, like one that is gone.
 */
export function useKeptPicture(src: string | undefined, width: number): string | undefined {
  return useProxiedImageSrc(src, {
    forceProxy: true,
    persistent: true,
    thumbWidthPx: width,
  });
}

/** It comes up over the colour that kept its place, and says when it can't. */
export function Pic({
  src,
  width,
  onBad,
  style,
}: {
  src: string;
  width: number;
  onBad: () => void;
  style?: CSSProperties;
}) {
  const kept = useKeptPicture(src, width);
  const [here, setHere] = useState<string | null>(null);
  if (!kept) return null;
  return (
    <img
      ref={(img) => {
        if (img?.complete && img.naturalWidth > 0 && here !== kept) setHere(kept);
      }}
      src={kept}
      alt=""
      className="ab-pic"
      data-here={here === kept || undefined}
      style={style}
      draggable={false}
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={() => setHere(kept)}
      onError={onBad}
    />
  );
}

/** The first of these that loads, or Pier's drawn mark. */
export function Logo({
  name,
  logos,
  bad,
  onBad,
}: {
  name: string;
  logos: string[];
  bad: ReadonlySet<string>;
  onBad: (src: string) => void;
}) {
  const src = logos.find((one) => !bad.has(one));
  const mark = src ? null : markOf(name);
  return (
    <span className="ab-icon" data-mark={mark?.name}>
      {src ? (
        <Pic key={src} src={src} width={256} onBad={() => onBad(src)} />
      ) : (
        <svg
          viewBox="0 0 48 48"
          aria-hidden
          style={{ background: mark!.ground, color: mark!.ink }}
          dangerouslySetInnerHTML={{ __html: mark!.shape }}
        />
      )}
    </span>
  );
}

/** Which pictures did not come, for as long as this add-on is shown. */
export function useBadPictures(): [ReadonlySet<string>, (src: string) => void] {
  const [bad, setBad] = useState<ReadonlySet<string>>(new Set());
  return [bad, (src) => setBad((now) => (now.has(src) ? now : new Set(now).add(src)))];
}

const grounds = new Map<string, string | null>();

/** The colour a logo stands on: the one of its corners, when those are filled and agree. */
export function groundOf(pixels: ArrayLike<number>, size: number): string | null {
  const at = (x: number, y: number) => {
    const i = (y * size + x) * 4;
    return [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, pixels[i + 3]!];
  };
  // The middle of each side: the corners of an app's icon are often cut off round.
  const edge = Math.max(1, Math.round(size * 0.06));
  const half = size >> 1;
  const sides = [
    at(half, edge),
    at(half, size - 1 - edge),
    at(edge, half),
    at(size - 1 - edge, half),
  ];
  if (sides.some((side) => side[3]! < 240)) return null;
  const middle = [0, 1, 2].map((c) => sides.reduce((sum, side) => sum + side[c]!, 0) / 4);
  if (sides.some((side) => middle.some((value, c) => Math.abs(value - side[c]!) > 48))) return null;
  return `rgb(${middle.map(Math.round).join(" ")})`;
}

export function useLogoGround(logo: string | undefined, known: string | undefined): string | null {
  const kept = useKeptPicture(known ? undefined : logo, 256);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!kept || grounds.has(kept)) return;
    let alive = true;
    const img = document.createElement("img");
    // Without the owner's leave to read it the picture shows, but its colour stays unknown.
    img.crossOrigin = "anonymous";
    img.onload = () => {
      let found: string | null = null;
      try {
        const size = 32;
        const canvas = Object.assign(document.createElement("canvas"), {
          width: size,
          height: size,
        });
        const pen = canvas.getContext("2d", { willReadFrequently: true });
        if (pen) {
          pen.drawImage(img, 0, 0, size, size);
          found = groundOf(pen.getImageData(0, 0, size, size).data, size);
        }
      } catch {
        found = null;
      }
      grounds.set(kept, found);
      if (alive) redraw((n) => n + 1);
    };
    img.onerror = () => void grounds.set(kept, null);
    img.src = kept;
    return () => {
      alive = false;
    };
  }, [kept]);
  return known ?? (kept ? (grounds.get(kept) ?? null) : null);
}

export const bannerStyle = (banner: Banner): CSSProperties => ({
  objectPosition: `50% ${banner.y}%`,
});

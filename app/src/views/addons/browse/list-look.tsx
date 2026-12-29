import { useEffect, useMemo, useState } from "react";
import { picturesOf } from "@/lib/addons-store/brand-pictures";
import { markOf } from "@/lib/addons-store/browse";
import type { AddonFamily } from "@/lib/addons-store/link-kind";
import { AppIcon } from "./app-icon";
import { Logo, useBadPictures, useKeptPicture } from "./pictures";

/** The colours of the lists Pier knows, so that no two beside each other look alike. */
const TINTS: Record<string, string> = {
  "seanime-contributions": "#8c6b38",
  "seanime-marketplace": "#5a4aa0",
  "seanime-official": "#0e7566",
  aidoku: "#b0243f",
  mangayomi: "#ab4a1c",
  "mangayomi-swak": "#7a3f8f",
  lnreader: "#2b6171",
  nuvio: "#1c6ea9",
  "nuvio-yoru": "#a3841c",
  grayjay: "#1682ad",
  cloudstream: "#2752a6",
};
const OWN: Partial<Record<AddonFamily, string>> = { stremio: "#3d41ad", harbor: "#a14a43" };
/** For a list whose logos have no colour, or didn't come. */
const PLAIN = "#4a4f5e";

/** The colour there is most of in a logo, white and grey left out. Null when it has none. */
export function strongestOf(pixels: ArrayLike<number>): string | null {
  const hues = Array.from({ length: 18 }, () => [0, 0, 0, 0]);
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
    const most = Math.max(r, g, b);
    const span = most - Math.min(r, g, b);
    if (pixels[i + 3]! < 128 || span < 28) continue;
    const turn = most === r ? (g - b) / span : most === g ? 2 + (b - r) / span : 4 + (r - g) / span;
    const hue = hues[Math.floor(((turn + 6) % 6) * 3) % 18]!;
    const weight = span * span;
    [r, g, b, 1].forEach((value, c) => (hue[c]! += value * weight));
  }
  const all = hues.reduce((sum, hue) => sum + hue[3]!, 0);
  if (all < 40_000) return null;
  const best = hues.reduce((a, b) => (b[3]! > a[3]! ? b : a));
  const colour = best.slice(0, 3).map((value) => value / best[3]!);
  // White words stand near it: never a glaring one.
  const down = Math.min(1, 170 / Math.max(...colour));
  return `rgb(${colour.map((value) => Math.round(value * down)).join(" ")})`;
}

/** Read once for each logo, however often its list is drawn. */
const read = new Map<string, string | null>();

function useStrongest(logo: string | undefined): string | null | undefined {
  const kept = useKeptPicture(logo && !read.has(logo) ? logo : undefined, 256);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!logo || !kept || read.has(logo)) return;
    let alive = true;
    const img = document.createElement("img");
    img.crossOrigin = "anonymous";
    const done = (colour: string | null) => {
      read.set(logo, colour);
      if (alive) redraw((n) => n + 1);
    };
    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const pen = canvas.getContext("2d", { willReadFrequently: true })!;
        pen.drawImage(img, 0, 0, size, size);
        done(strongestOf(pen.getImageData(0, 0, size, size).data));
      } catch {
        // Its owner doesn't let it be read.
        done(null);
      }
    };
    img.onerror = () => done(null);
    img.src = kept;
    return () => {
      alive = false;
    };
  }, [logo, kept]);
  return logo ? read.get(logo) : null;
}

type Held = { name: string; icon?: string | null; nsfw?: boolean };
type Shown = { name: string; logos: string[] };

/** This many different ones on a wall, and this many places on it. */
const MOST = 10;
const PLACES = 15;

/** What a wall shows of a list: real logos, and Pier's own signs only when there are too few. */
export function wallOf(held: readonly Held[], bad: ReadonlySet<string> = new Set()): Shown[] {
  const real = new Map<string, Shown>();
  const drawn = new Map<string, Shown>();
  for (const { name, icon, nsfw } of held) {
    if (nsfw) continue;
    const logos = picturesOf({ name, logo: icon }).logos.filter((src) => !bad.has(src));
    if (logos[0]) real.set(logos[0], real.get(logos[0]) ?? { name, logos });
    else {
      const { name: sign, ground } = markOf(name);
      const key = `${sign}|${ground}`;
      if (drawn.size < MOST) drawn.set(key, drawn.get(key) ?? { name, logos: [] });
    }
    if (real.size >= MOST) break;
  }
  const shown = [...real.values()];
  return shown.length > 2 ? shown : [...shown, ...drawn.values()].slice(0, MOST);
}

export type ListLook = {
  tint: string;
  wall: Shown[];
  bad: ReadonlySet<string>;
  markBad: (src: string) => void;
};

/** The colour of a list and the logos on it. Nothing is asked for before it is near. */
export function useListLook(
  { known, family, held }: { known?: string; family: AddonFamily; held: readonly Held[] },
  near: boolean,
): ListLook {
  const [bad, markBad] = useBadPictures();
  const wall = useMemo(() => wallOf(held, bad), [held, bad]);
  const fixed = (known && TINTS[known]) || OWN[family];
  const ask = (n: number) => (near && !fixed ? wall[n]?.logos[0] : undefined);
  const first = useStrongest(ask(0));
  const second = useStrongest(first === null ? ask(1) : undefined);
  const third = useStrongest(first === null && second === null ? ask(2) : undefined);
  return { tint: fixed || first || second || third || PLAIN, wall, bad, markBad };
}

/** The list's own add-ons, tilted, going out into its colour. The app's icon when none is known. */
export function ListWall({
  family,
  look,
  near,
}: {
  family: AddonFamily;
  look: ListLook;
  near: boolean;
}) {
  const { wall, bad, markBad } = look;
  const count = wall.length;
  // Each row starts further on, so the same one never stands above itself.
  const step = count > 8 ? 5 : count > 3 ? 2 : 1;
  return (
    <span className="ab-list-wall" aria-hidden>
      <span>
        {near &&
          Array.from({ length: PLACES }, (_, n) => {
            const one = wall[((n % 5) + Math.floor(n / 5) * step) % count];
            return one ? (
              <Logo key={n} name={one.name} logos={one.logos} bad={bad} onBad={markBad} />
            ) : (
              <AppIcon key={n} family={family} />
            );
          })}
      </span>
    </span>
  );
}

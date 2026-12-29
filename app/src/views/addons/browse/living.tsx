import { createContext, useContext } from "react";
import { createPortal } from "react-dom";
import { LivingColor } from "@/components/living-color";
import { colorsAsArt, useLivingArt } from "@/lib/living-color";
import { useTransparency } from "@/lib/transparency";

/** Whether the Add-ons page is the one in front. */
export const InFront = createContext(false);

/** Where a window keeps its colours: behind everything in it. */
export const WindowGround = createContext<HTMLElement | null>(null);

/** A tab without a picture of its own is as calm with Transparency on as it is without. */
const CALM = colorsAsArt("#1c1e25", "#1c1e25", "#2b2e38", "#22252d");

/** Lends a picture's colours to the page behind, while the page is in front. */
export const useLent = (art: string | undefined): void => useLivingArt(art, useContext(InFront));

/** What the page has when nothing on it lends its colours. It stands before everything that does:
 *  the last one to come is the one that shows. */
export function PageColour() {
  useLent(CALM);
  return null;
}

/** The colours of a window's own picture behind all of it, or calm ones, with Transparency on. */
export function WindowColour({ art = CALM }: { art?: string }) {
  const ground = useContext(WindowGround);
  const { on } = useTransparency();
  return on && ground ? createPortal(<LivingColor art={art} />, ground) : null;
}

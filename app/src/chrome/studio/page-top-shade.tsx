import { useTitleMenu } from "./title-menu";

/**
 * The shade at the top of a page. It starts beside the menu, so under a full screen title, which
 * lets the page's colors through with Transparency on, it would be a band with a hard edge.
 */
export function PageTopShade() {
  if (useTitleMenu() !== null) return null;
  return (
    <div
      aria-hidden
      data-page-top-shade=""
      className="pointer-events-none absolute inset-x-0 top-0 z-30 h-24 bg-gradient-to-b from-canvas/85 via-canvas/40 to-transparent"
    />
  );
}

import { STUDIO_DURATION, STUDIO_EASE } from "@/components/studio";

/** A window opening from what was pressed: the reveal and the poster's flight share this. */
export const PANEL_OPEN_MS = 300;

const AWAY: Keyframe = { opacity: 0, transform: "translateY(10px) scale(0.975)" };
export const PANEL_CLOSE: Keyframe[] = [{ opacity: 1, transform: "none" }, AWAY];

/** The window of a film and of an add-on opens the same way: out of what was pressed. */
export function openPanel({
  frame,
  body,
  scrim,
  opener,
  onOpener,
}: {
  frame: HTMLElement;
  body: HTMLElement;
  scrim: HTMLElement | null;
  opener: DOMRect | null;
  /** What else moves when there is something it opens out of. */
  onOpener?: (opener: DOMRect) => Animation[] | null;
}): Animation[] {
  const animations: Animation[] = [];
  const to = frame.getBoundingClientRect();
  if (opener && to.width > 0 && to.height > 0) {
    // Never scale the frame itself (a 2:3 poster rect would squash the panel). The panel is
    // revealed outward from the poster with a clip, and the poster flies on its own.
    const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
    const top = clamp(opener.top - to.top, to.height);
    const left = clamp(opener.left - to.left, to.width);
    const bottom = clamp(to.bottom - opener.bottom, to.height - top);
    const right = clamp(to.right - opener.right, to.width - left);
    animations.push(
      frame.animate(
        [
          {
            clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round 8px)`,
            opacity: 0.4,
          },
          { clipPath: "inset(0px 0px 0px 0px round 12px)", opacity: 1 },
        ],
        { duration: PANEL_OPEN_MS, easing: STUDIO_EASE.out },
      ),
    );
    animations.push(...(onOpener?.(opener) ?? []));
  } else {
    animations.push(
      frame.animate([AWAY, { opacity: 1, transform: "none" }], {
        duration: STUDIO_DURATION.page,
        easing: STUDIO_EASE.out,
      }),
    );
  }
  animations.push(
    body.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: STUDIO_DURATION.base,
      delay: 90,
      easing: STUDIO_EASE.out,
      fill: "backwards",
    }),
  );
  if (scrim)
    animations.push(
      scrim.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: STUDIO_DURATION.slow,
        easing: STUDIO_EASE.out,
      }),
    );
  return animations;
}

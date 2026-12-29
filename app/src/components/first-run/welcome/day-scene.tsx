import type { Ref } from "react";
import day from "@/assets/welcome/day.webp";
import boatPicture from "@/assets/welcome/day-boat.webp";
import pierPicture from "@/assets/welcome/day-pier.webp";

/** The pictures were cut from one that is 2000 high; the scene hangs on the window's far edge. */
export const cut = (height: number, right: number, top: number, w: number, h: number) => ({
  right: (right * height) / 2000,
  top: (top * height) / 2000,
  width: (w * height) / 2000,
  height: (h * height) / 2000,
});

/** How far the boat is moved on the screen, in pixels: `bp()` of the shader. */
export function boatShift(t: number, height: number) {
  const by = (0.03 * Math.sin(t * 0.7) * height) / 17;
  return `translate3d(${(by * 0.169).toFixed(2)}px, ${(by * -0.986).toFixed(2)}px, 0)`;
}

/** The pier and the boat from above: the baked water, the live water over it, then both pictures. */
export function DayScene({
  height,
  mirrored,
  canvas,
  boat,
}: {
  height: number;
  mirrored: boolean;
  canvas: Ref<HTMLCanvasElement>;
  boat: Ref<HTMLImageElement>;
}) {
  return (
    <div className="pw-scene" style={mirrored ? { transform: "scaleX(-1)" } : undefined}>
      <img src={day} alt="" draggable={false} className="pw-base" />
      <div className="pw-shade" />
      <canvas ref={canvas} className="pw-water" aria-hidden />
      <img
        ref={boat}
        src={boatPicture}
        alt=""
        draggable={false}
        className="pw-cut"
        style={cut(height, 930, 460, 380, 600)}
      />
      <img
        src={pierPicture}
        alt=""
        draggable={false}
        className="pw-cut"
        style={cut(height, 400, 0, 720, 1560)}
      />
    </div>
  );
}

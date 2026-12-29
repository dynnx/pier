import type { CSSProperties } from "react";
import { useMusicArtworkColor } from "@/lib/music/appearance";
import "./studio-lists.css";

/** The colour of the cover, which the top of a list's page fades out of. */
export function useListGround(cover: string | undefined, on: boolean): CSSProperties | undefined {
  const tint = useMusicArtworkColor(cover, on);
  return on && tint ? ({ "--list-tint": tint.color } as CSSProperties) : undefined;
}

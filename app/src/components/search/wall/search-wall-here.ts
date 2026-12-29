import { isAndroidTv } from "@/lib/platform";

/** Whether the Studio look has Search as a wall of pictures. Google TV keeps the page it had. */
export function searchWallHere(): boolean {
  return !isAndroidTv();
}

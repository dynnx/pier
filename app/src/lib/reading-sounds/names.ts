import type { ReadingSound } from "./make";

/** In the order they are offered. Shown through `t`. */
export const READING_SOUND_NAMES: Array<{ id: ReadingSound | "off"; label: string }> = [
  { id: "off", label: "Off" },
  { id: "rain", label: "Rain" },
  { id: "fire", label: "Fireplace" },
  { id: "cafe", label: "Quiet cafe" },
];

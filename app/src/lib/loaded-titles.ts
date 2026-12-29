import type { Meta } from "@/lib/cinemeta";

const KEEP = 140;
let kept: { profile: string; titles: Meta[] } = { profile: "", titles: [] };

/** Home says what it has on screen, so Search can show those pictures without asking again. */
export function noteLoadedTitles(profile: string, titles: Meta[]): void {
  kept = { profile, titles: titles.slice(0, KEEP) };
}

/** Only for the profile that loaded them: another person's rows are not theirs to see. */
export function loadedTitles(profile: string): Meta[] {
  return kept.profile === profile ? kept.titles : [];
}

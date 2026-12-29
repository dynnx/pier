const KEY = "harbor.multiview.volume";

/** One volume for all tiles, since only one of them is heard. Full until it was changed. */
export function readMultiviewVolume(): number {
  try {
    const saved = Number.parseFloat(localStorage.getItem(KEY) ?? "");
    return saved > 0 && saved <= 1 ? saved : 1;
  } catch {
    return 1;
  }
}

/** Silence is not kept: the next time would look like a channel without sound. */
export function saveMultiviewVolume(volume: number): void {
  if (!(volume > 0)) return;
  try {
    localStorage.setItem(KEY, String(volume));
  } catch {
    /* ignore */
  }
}

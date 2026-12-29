export const ADDON_PREFIX = "key|addon|";

/**
 * An addon's address can hold a key, so its name in the file is a digest of it: two 32-bit
 * FNV-style hashes over the UTF-16 code units, the same in every Harbor.
 */
export function addonKey(url: string): string {
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  for (let i = 0; i < url.length; i++) {
    const c = url.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619) >>> 0;
    b = Math.imul(b ^ c, 2246822507) >>> 0;
  }
  return ADDON_PREFIX + a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

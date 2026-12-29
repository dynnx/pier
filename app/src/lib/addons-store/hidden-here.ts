const KEY = "harbor.addons.hidden.v1.";

/**
 * Add-ons another device took off. This device leaves the account's list to that one, so until
 * it is done they stay in the account and are only left out here.
 */
export function readHidden(profile: string, account: string): string[] {
  try {
    const held = JSON.parse(localStorage.getItem(KEY + profile) ?? "null") as {
      account?: string;
      urls?: unknown;
    } | null;
    if (held?.account !== account || !Array.isArray(held.urls)) return [];
    return held.urls.filter((url): url is string => typeof url === "string");
  } catch {
    return [];
  }
}

function save(profile: string, account: string, urls: string[]): void {
  try {
    if (urls.length === 0) localStorage.removeItem(KEY + profile);
    else localStorage.setItem(KEY + profile, JSON.stringify({ account, urls }));
  } catch {
    // With a full storage the add-on shows again, which loses nothing.
  }
}

export function hideHere(profile: string, account: string, url: string): void {
  save(profile, account, [...new Set([...readHidden(profile, account), url])]);
}

/** Keeps only the marks `keep` holds for. */
export function keepHidden(profile: string, account: string, keep: (url: string) => boolean): void {
  const held = readHidden(profile, account);
  const kept = held.filter(keep);
  if (kept.length !== held.length) save(profile, account, kept);
}

/** The key Pier puts in the path of its streaming server's address. Who has it can use the server. */
export const SERVER_KEY = "[a-km-np-z2-9]{26}";
const WITH_KEY = new RegExp(`^(https?://[^/?#]+)/(${SERVER_KEY})(?=[/?#]|$)`, "i");

export const hasServerKey = (url: string): boolean => WITH_KEY.test(url);

const ANY_KEY = new RegExp(`(?:/|%2F)${SERVER_KEY}(?![a-z0-9])`, "i");

/** Also when the address with the key is only a part of this one. */
export const mayHoldServerKey = (url: string): boolean => ANY_KEY.test(url);

/** The address without its key, for text that leaves this device. Other addresses stay as they are. */
export const withoutServerKey = (url: string): string => url.replace(WITH_KEY, "$1");

// A download or a remembered film from a streaming server: the key comes before the torrent.
const TORRENT_LINK = new RegExp(
  `https?(?:://|%3A%2F%2F)[^/?#%\\s"]+(?:%3A\\d+)?(?:/|%2F)(${SERVER_KEY})(?=(?:/|%2F)(?:stream(?:/|%2F))?[0-9a-f]{40}(?![0-9a-z]))`,
  "gi",
);

/**
 * Takes every key out of what goes into a backup: those in the address of the settings and those in
 * links to a torrent. Other sites have paths that look alike, so only known keys are taken out.
 */
export function takeOutServerKeys(data: Record<string, string>, settings: string[]): void {
  const keys = new Set<string>();
  for (const raw of settings) {
    try {
      const url = (JSON.parse(raw) as { remoteStreamServerUrl?: unknown } | null)
        ?.remoteStreamServerUrl;
      const key = typeof url === "string" ? WITH_KEY.exec(url.trim())?.[2] : null;
      if (key) keys.add(key.toLowerCase());
    } catch {
      /* damaged settings hold no address that is used */
    }
  }
  for (const text of Object.values(data))
    for (const link of text.matchAll(TORRENT_LINK)) keys.add(link[1].toLowerCase());
  if (keys.size === 0) return;
  const known = new RegExp(`(?:/|%2F)(?:${[...keys].join("|")})(?![a-z0-9])`, "gi");
  for (const name of Object.keys(data)) data[name] = data[name].replace(known, "");
}

/** Takes a saved streaming server address with a key out of a settings record. */
export function settingsWithoutServerKey(raw: string): string {
  try {
    const settings = JSON.parse(raw) as Record<string, unknown> | null;
    const url = settings?.remoteStreamServerUrl;
    if (!settings || typeof url !== "string" || !hasServerKey(url.trim())) return raw;
    const { remoteStreamServerUrl: _left, ...rest } = settings;
    void _left;
    return JSON.stringify(rest);
  } catch {
    return raw;
  }
}

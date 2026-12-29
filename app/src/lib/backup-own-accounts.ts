import { THEME_SESSION } from "./backup-sign-ins";
import { stays, type RestorePart } from "./restore-missing";
import { getSecret, isSharedSignIn } from "./secret-store";

type Session = Record<string, unknown> & { user?: { id?: unknown } };

const session = (text: string): Session | null => {
  try {
    const held: unknown = JSON.parse(text);
    return held && typeof held === "object" ? (held as Session) : null;
  } catch {
    return null;
  }
};
const by = (field: string) => (text: string) => session(text)?.[field];

const LASTFM = "harbor.lastfm.v1";

/** Which account a stored sign-in is of. Nothing when it doesn't say: tokens change by themselves. */
const ACCOUNTS: Record<string, { name: string; who: (text: string) => unknown }> = {
  "harbor.trakt.session.v1": { name: "Trakt", who: by("username") },
  "harbor.simkl.session.v1": { name: "Simkl", who: by("username") },
  // The key is all there is of this one.
  "harbor.refract.key.v1": { name: "Refract", who: (text) => text },
  "harbor.anilist.session.v1": { name: "AniList", who: by("userName") },
  "harbor.mal.session.v1": { name: "MyAnimeList", who: by("userName") },
  "harbor.publicmetadb.session.v1": { name: "PublicMetaDB", who: by("username") },
  [THEME_SESSION]: { name: "Community", who: (text) => session(text)?.user?.id },
};

const differ = (own: unknown, file: unknown): boolean => {
  const [mine, theirs] = [own, file].map((who) =>
    typeof who === "string" || typeof who === "number" ? String(who).trim().toLowerCase() : "",
  );
  return mine !== "" && theirs !== "" && mine !== theirs;
};

/** What to say when `own` stays although the file has `file` under this key; null when it is the same account. */
export function otherAccount(
  key: string,
  own: string | null,
  file: string | undefined,
): RestorePart | null {
  const base = Object.keys(ACCOUNTS).find((one) => key === one || key.startsWith(`${one}.`));
  if (!base || !own || !file) return null;
  const { name, who } = ACCOUNTS[base];
  return differ(who(own), who(file)) ? stays(name) : null;
}

/**
 * The sign-ins for the whole device that stay as they are. `placed` is what the restore writes: a
 * sign-in of the file goes under a person there, which nothing reads as long as the device has one.
 */
export function deviceAccountsThatStay(
  data: Record<string, string>,
  placed: Record<string, string>,
  open: string,
): RestorePart[] {
  const parts: (RestorePart | null)[] = [];
  for (const base of Object.keys(ACCOUNTS).filter(isSharedSignIn)) {
    const left = Object.keys(placed).find((key) => key.startsWith(`${base}.`));
    const file = data[base] ?? placed[`${base}.${open}`] ?? (left && placed[left]);
    parts.push(otherAccount(base, getSecret(base), file));
  }
  const [key, name] = [`${LASTFM}.sessionKey`, `${LASTFM}.username`];
  if (getSecret(key) && data[key] && differ(getSecret(name), data[name]))
    parts.push(stays("Last.fm"));
  return parts.filter((part) => part !== null);
}

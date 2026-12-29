/** Fired when an account's list was read from Stremio, so changes that wait can be sent. */
export const ACCOUNT_ADDONS_READ = "harbor:account-addons-read";

const KEY = "harbor.addons.waiting.v1.";
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** A change made here that the account does not have yet. At most one is held per address. */
export type WaitingChange = {
  id: string;
  url: string;
  add: boolean;
  /** Addresses that go with it: the ones it took the place of. */
  replaces: string[];
  at: number;
};

// What could not be saved, so a full storage does not lose it during this run.
const unsaved = new Map<string, string>();

/** The changes of one profile that wait for `account`. Those for an earlier account are not its. */
export function readWaiting(profile: string, account: string): WaitingChange[] {
  try {
    const raw = unsaved.get(profile) ?? localStorage.getItem(KEY + profile);
    const held = JSON.parse(raw ?? "null") as { account?: string; changes?: unknown } | null;
    if (held?.account !== account || !Array.isArray(held.changes)) return [];
    return (held.changes as WaitingChange[]).filter(
      (c) => typeof c?.url === "string" && Array.isArray(c.replaces) && Date.now() - c.at < KEEP_MS,
    );
  } catch {
    return [];
  }
}

/** Those of `addons` that were not taken off here: the account may not know of it yet. */
export function withoutRemoved<T extends { transportUrl: string }>(
  profile: string,
  account: string,
  addons: T[],
): T[] {
  const off = new Set(
    readWaiting(profile, account)
      .filter((c) => !c.add)
      .map((c) => c.url),
  );
  return off.size ? addons.filter((a) => !off.has(a.transportUrl)) : addons;
}

function save(profile: string, account: string, changes: WaitingChange[]): void {
  const raw = JSON.stringify({ account, changes });
  try {
    if (changes.length === 0) localStorage.removeItem(KEY + profile);
    else localStorage.setItem(KEY + profile, raw);
    unsaved.delete(profile);
  } catch {
    unsaved.set(profile, raw);
  }
}

const withoutRemovalOf = (changes: WaitingChange[], url: string): WaitingChange[] =>
  changes
    .filter((c) => c.add || c.url !== url)
    .map((c) => ({ ...c, replaces: c.replaces.filter((u) => u !== url) }));

/** The add-on was put back since, on another device, so nothing that waits takes it off. */
export function keepInAccount(profile: string, account: string, url: string): void {
  const held = readWaiting(profile, account);
  if (held.length > 0) save(profile, account, withoutRemovalOf(held, url));
}

/** Holds a change until the account has it. Gives the id to ask about it by. */
export function holdChange(
  profile: string,
  account: string,
  change: { url: string; add: boolean; replaces?: string[] },
): string {
  const { url, add } = change;
  const over = new Set([url, ...(change.replaces ?? [])]);
  const held = readWaiting(profile, account);
  const carried = held.filter((c) => over.has(c.url)).flatMap((c) => c.replaces);
  const replaces = [...new Set([...(change.replaces ?? []), ...carried])].filter((u) => u !== url);
  const others = held.filter((c) => !over.has(c.url));
  const rest = add ? withoutRemovalOf(others, url) : others;
  const id = `${Date.now()}-${Math.random()}`;
  save(profile, account, [...rest, { id, url, add, replaces, at: Date.now() }]);
  return id;
}

export function dropWaiting(profile: string, account: string, ids: string[]): void {
  const held = readWaiting(profile, account);
  save(
    profile,
    account,
    held.filter((c) => !ids.includes(c.id)),
  );
}

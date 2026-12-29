/**
 * Whose words are in which store, for the profile the Pier account goes with (owner.ts). The first
 * account has the main store. An account that keeps those words out gets a store of its own, so the
 * words stay here for the person they are from. What is open is written down: signed out, the last
 * account's words stay. The name of the key keeps it out of a backup, where the stores are not either.
 */
const KEY = "harbor.github.subling-stores.v1";
const MAIN = "";

/** `of`: the account of each store. Null: there was one before, but nobody knows which. */
type Stores = { open: string; of: Record<string, string | null> };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function read(): Stores {
  try {
    const held = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Stores> | null;
    if (held && typeof held.open === "string" && held.of && typeof held.of === "object")
      return { open: held.open, of: { ...held.of } };
  } catch {
    // Damaged: the main store is still there.
  }
  return { open: MAIN, of: {} };
}
const write = (stores: Stores) => localStorage.setItem(KEY, JSON.stringify(stores));

export const openStore = (): string | null => read().open || null;

/** Undefined: nobody has looked yet. */
export const accountOfOpenStore = (): string | null | undefined => {
  const { open, of } = read();
  return of[open];
};

/** Opens the store this account has here. False when it has none. */
export function openStoreOf(login: string): boolean {
  const { open, of } = read();
  const own = (id: string) => of[id] != null && same(of[id], login);
  if (own(open)) return true;
  const other = Object.keys(of).find(own);
  if (other === undefined) return false;
  write({ open: other, of });
  return true;
}

/** Opens words that were kept out before anyone knew whose they are: a new account may be theirs. */
export function openLooseStore(): void {
  const { of } = read();
  const loose = Object.keys(of).find((id) => of[id] === null);
  if (loose !== undefined) write({ open: loose, of });
}

/** The open store is this account's from now on. Null: someone's, but nobody knows whose. */
export function giveOpenStore(login: string | null): void {
  const { open, of } = read();
  write({ open, of: { ...of, [open]: login } });
}

/** Opens a new store, for this account. */
export function giveNewStore(id: string, login: string): void {
  write({ open: id, of: { ...read().of, [id]: login } });
}

/** The name a store of this account has, of letters the app takes in a file's name. */
export const storeName = (login: string): string =>
  `account-${login.toLowerCase().replace(/[^a-z0-9-]/g, (c) => `_${c.codePointAt(0)!.toString(16)}`)}`.slice(
    0,
    70,
  );

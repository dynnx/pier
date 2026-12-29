import { getSecret, secretsSettled, setSecret } from "@/lib/secret-store";

/**
 * Whose Pier account a Subling sign-in belongs to: it came with that account, or was made here by
 * hand and is shared through it. Another person's account never gets it. Kept beside the Pier
 * sign-in, so it is in no backup; of a sign-in itself only a digest is kept, except of one that
 * still has to be tried.
 */
const KEY = "harbor.github.session.v1.subling";
const SESSION_KEY = "harbor.github.session.v1";
const MOST = 60;

type Owner = { of: string; came: boolean };
/** `of` null: it came while nobody was signed in to Pier, from a paired phone. */
export type Offer = { token: string; of: string | null };
type Notes = {
  owners: Record<string, Owner>;
  /** Not tried yet, or without an answer from GitHub, by profile. */
  waiting: Record<string, Offer>;
  /** The account at the last look, and how often that changed. */
  last?: string | null;
  turn: number;
  /** The turn each profile's book of keys was last used in. */
  books: Record<string, number>;
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function read(): Notes {
  let held: Partial<Notes> | null = null;
  try {
    held = JSON.parse(getSecret(KEY) ?? "null") as Partial<Notes> | null;
  } catch {
    // Damaged: as if nothing was noted.
  }
  return {
    turn: 0,
    ...held,
    owners: { ...held?.owners },
    waiting: { ...held?.waiting },
    books: { ...held?.books },
  };
}
const write = (notes: Notes) => setSecret(KEY, JSON.stringify(notes));

function digest(token: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < token.length; i++) {
    a = Math.imul(a ^ token.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ token.charCodeAt(i), 1597334677);
  }
  return `${token.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

let seen = false;
/**
 * Who is signed in to Pier, as it is stored: on Pier Server another tab may have changed it. Null:
 * nobody. Undefined: the stored sign-ins have not been read yet.
 */
export function pierLogin(): string | null | undefined {
  let login: string | null = null;
  try {
    login =
      (JSON.parse(getSecret(SESSION_KEY) ?? "null") as { login?: string } | null)?.login || null;
  } catch {
    login = null;
  }
  if (login) seen = true;
  else if (!seen && !secretsSettled()) return undefined;
  const notes = read();
  if (notes.last !== login) write({ ...notes, last: login, turn: notes.turn + 1 });
  return login;
}

export function noteOwner(token: string, of: string, came: boolean): void {
  const notes = read();
  const key = digest(token);
  const held = notes.owners[key];
  if (held && same(held.of, of)) return;
  delete notes.owners[key];
  const kept = Object.entries(notes.owners).slice(1 - MOST);
  // Made by hand stays made by hand.
  const owner = { of, came: held ? held.came : came };
  write({ ...notes, owners: { ...Object.fromEntries(kept), [key]: owner } });
}

export const cameWithAccount = (token: string): boolean =>
  read().owners[digest(token)]?.came === true;

/** The Pier account a sign-in is noted for. */
export const ownerOf = (token: string): string | null => read().owners[digest(token)]?.of ?? null;

/** Another person's than who is signed in now. `login` is the GitHub account Subling itself uses. */
export function ofAnother(token: string, login: string): boolean {
  const owner = read().owners[digest(token)];
  const pier = pierLogin();
  return !!(owner && pier) && !same(owner.of, pier) && !same(login, pier);
}

/** Did a sign-in come with an account that is no longer signed in here? */
export function someoneLeft(): boolean {
  const pier = pierLogin();
  if (pier === undefined) return false;
  return Object.values(read().owners).some(({ of, came }) => came && !(pier && same(of, pier)));
}

/** An offer of an account that is no longer signed in here. */
export function outdated({ of }: Offer): boolean {
  const pier = pierLogin();
  return of !== null && pier !== undefined && !(pier && same(of, pier));
}

export const waitingOffer = (profile: string): Offer | undefined => read().waiting[profile];

export function keepWaiting(profile: string, offer: Offer): void {
  const notes = read();
  const held = notes.waiting[profile];
  if (held?.token === offer.token && held.of === offer.of) return;
  write({ ...notes, waiting: { ...notes.waiting, [profile]: offer } });
}

/** Tried, or no longer wanted. */
export function stopWaiting(profile: string, token?: string): void {
  const notes = read();
  const held = notes.waiting[profile];
  if (!held || (token && held.token !== token)) return;
  delete notes.waiting[profile];
  write(notes);
}

export function forgetOutdated(): void {
  const notes = read();
  for (const [profile, offer] of Object.entries(notes.waiting))
    if (outdated(offer)) stopWaiting(profile);
}

/**
 * True once after another sign-in to Pier than the one a profile's book of keys was used with. The
 * time in it of Subling's sign-in would hold off the one of the account signed in now.
 */
export function bookOfAnotherSignIn(profile: string): boolean {
  if (!pierLogin()) return false;
  const notes = read();
  const held = notes.books[profile];
  if (held === notes.turn) return false;
  write({ ...notes, books: { ...notes.books, [profile]: notes.turn } });
  return held !== undefined;
}

import { readPersistedCollectionSnapshot, type Collection } from "@/lib/collections";
import { durableSetItem } from "@/lib/durable-store";
import type { MembershipProfile } from "@/lib/membership-operations";
import { currentAuthor } from "@/lib/theme-auth";
import { agreedOf, isSame, type Agreed } from "./collections-merge";

// What the account and this device last agreed on, one key per profile beside its collections.
// Without it a change that was never sent made the copy here look newer than the account.
const PREFIX = "harbor.collections.";
const AGREED_KEY = `${PREFIX}agreed.v1`;

type Saved = { who: string; lists: Record<string, Agreed> };

const keyFor = (store: string): string =>
  store === `${PREFIX}v1` ? AGREED_KEY : `${AGREED_KEY}.${store.slice(PREFIX.length)}`;

function whoIsIn(): string | null {
  const author = currentAuthor();
  return author?.id || author?.handle || null;
}

const isAgreed = (value: unknown): value is Agreed => {
  const entry = value as Partial<Agreed> | null | undefined;
  return (
    typeof entry?.at === "number" &&
    Array.isArray(entry.items) &&
    !!entry.texts &&
    typeof entry.texts === "object"
  );
};

/** Another account agreed on nothing with this device yet. */
function readLists(key: string, who: string): Record<string, Agreed> {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<Saved> | null;
    if (saved?.who !== who || !saved.lists || typeof saved.lists !== "object") return {};
    return Object.fromEntries(Object.entries(saved.lists).filter(([, entry]) => isAgreed(entry)));
  } catch {
    return {};
  }
}

export function agreedWithAccount(profile: MembershipProfile, id: string): Agreed | null {
  const who = whoIsIn();
  const snapshot = readPersistedCollectionSnapshot(profile);
  if (!who || "status" in snapshot) return null;
  const lists = readLists(keyFor(snapshot.key), who);
  return Object.hasOwn(lists, id) ? lists[id] : null;
}

/** Only after the copy here has taken over what the account holds. */
export function rememberAgreed(
  profile: MembershipProfile,
  account: Collection[],
  result?: Collection | null,
): void {
  const who = whoIsIn();
  const snapshot = readPersistedCollectionSnapshot(profile);
  if (!who || "status" in snapshot) return;
  const key = keyFor(snapshot.key);
  const known = readLists(key, who);
  const there = new Map(account.map((entry) => [entry.id, entry]));
  const lists: Record<string, Agreed> = {};
  for (const held of snapshot.containers as unknown as Collection[]) {
    const stored = there.get(held.id);
    if (result?.id === held.id) lists[held.id] = agreedOf(result);
    else if (stored && isSame(held, stored)) lists[held.id] = agreedOf(stored);
    else if (Object.hasOwn(known, held.id)) lists[held.id] = known[held.id];
  }
  try {
    durableSetItem(key, JSON.stringify({ who, lists } satisfies Saved));
  } catch {
    // The older agreement still holds: at worst a title taken off here comes back once.
  }
}

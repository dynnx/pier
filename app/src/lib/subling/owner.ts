import {
  activeProfileId,
  activeScopedProfileId,
  isNuvioProviderActive,
  primaryProfileId,
  profilesForSessionAdoption,
} from "@/lib/active-profile-id";
import { harborServer } from "@/lib/server/info";
import { openStore } from "./stores";

/**
 * Whose words the main Subling store holds. Until the Pier account is joined with Subling all
 * profiles of this device share it. From then on it belongs to one profile, and every other one has
 * a store of its own, so nobody else's words go to that person's GitHub.
 */
export const SUBLING_LINK_KEY = "harbor.subling.link.v1";

type Link = {
  profile: string;
  /** The two accounts someone chose to keep apart, so they are not asked again. */
  apart?: string;
};

function read(): Link | null {
  try {
    const held = JSON.parse(localStorage.getItem(SUBLING_LINK_KEY) ?? "null") as Link | null;
    return held && typeof held.profile === "string" && held.profile ? held : null;
  } catch {
    return null;
  }
}

const write = (link: Link) => localStorage.setItem(SUBLING_LINK_KEY, JSON.stringify(link));

/**
 * On a Nuvio account the profiles are its slots 1 to 6, and the one of Pier below them never changes.
 * Each slot says which store it has, "main" for the first one's. A new person in a slot gets a new
 * store, and when two slots change places these names go with them (nuvio-profiles.ts). The names of
 * the keys keep them out of a backup, where the stores are not either, and out of a Nuvio sign-out.
 */
const NUVIO_KEY = "harbor.github.subling-slots.v1";
export const NUVIO_STORE = "harbor.github.subling-slots.v1.";
const MAIN = "main";
const NUVIO_SLOTS = [1, 2, 3, 4, 5, 6];

const onNuvio = (): boolean => !harborServer() && isNuvioProviderActive();
const apartOnNuvio = (): boolean => localStorage.getItem(NUVIO_KEY) !== null;

/** Someone joined Subling, and the profiles of the Nuvio account still have those words together. */
export const nuvioStillShares = (): boolean => onNuvio() && read() !== null && !apartOnNuvio();

/** Who joined was deleted. Their words and sign-in are then nobody's on the Nuvio account either. */
export function ownerIsGone(): boolean {
  const owner = read()?.profile;
  return !!owner && owner !== "default" && !profilesForSessionAdoption().includes(owner);
}

function storeOfSlot(slot: string): string {
  const held = localStorage.getItem(NUVIO_STORE + slot);
  if (held) return held;
  const made = `nuvio-${slot}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  localStorage.setItem(NUVIO_STORE + slot, made);
  return made;
}

function otherSlots(): string[] {
  try {
    const held = JSON.parse(localStorage.getItem("harbor.nuvio.state.v1") ?? "null") as {
      profiles?: { profile_index?: number }[];
    } | null;
    const here = held?.profiles?.map((profile) => profile.profile_index) ?? [];
    return NUVIO_SLOTS.filter((slot) => slot !== 1 && here.includes(slot)).map(String);
  } catch {
    return [];
  }
}

/** The profile in use, as far as Subling's words go. */
export const wordsProfileId = (): string =>
  onNuvio() ? activeScopedProfileId() : activeProfileId();

export const sublingOwned = (): boolean => (onNuvio() ? apartOnNuvio() : read() !== null);

/**
 * The profile with the main store: who joined it, or the main profile while nobody has. When who
 * joined it is deleted it stays theirs, so their words and GitHub sign-in are never another one's.
 */
export function sublingOwner(): string {
  if (onNuvio()) {
    if (!apartOnNuvio()) return "nuvio-1";
    const slot = NUVIO_SLOTS.find((n) => localStorage.getItem(NUVIO_STORE + n) === MAIN);
    return slot ? `nuvio-${slot}` : "";
  }
  return read()?.profile ?? primaryProfileId();
}

/** The Nuvio profile with the main store, or null without a Nuvio account. */
export const nuvioOwner = (): string | null => (onNuvio() ? sublingOwner() : null);

/** May the profile in use join its Subling with the Pier account? */
export const ownsSubling = (): boolean => [sublingOwner(), "default"].includes(wordsProfileId());

/** The store of the profile in use. Null for the main one. Its owner has one per account (stores.ts). */
export function sublingSlot(): string | null {
  if (onNuvio()) {
    if (!sublingOwned()) return openStore();
    const held = storeOfSlot(activeScopedProfileId().slice("nuvio-".length));
    return held === MAIN ? openStore() : held;
  }
  const active = activeProfileId();
  if (!sublingOwned() || active === "default" || active === sublingOwner()) return openStore();
  return active;
}

/** The stores of everyone else. On a Nuvio account also those of the profiles without it. */
export function otherProfiles(): string[] {
  const held = read()?.profile ?? (onNuvio() ? primaryProfileId() : sublingOwner());
  const here = profilesForSessionAdoption().filter((id) => id !== held && id !== "default");
  return onNuvio() ? [...here, ...otherSlots().map(storeOfSlot)] : here;
}

export function ownSubling(): void {
  if (!onNuvio()) return write({ ...read(), profile: sublingOwner() });
  // Who has the main store without Nuvio is written down too: the two never share it unasked.
  if (!read()) write({ profile: primaryProfileId() || "default" });
  if (!ownerIsGone()) localStorage.setItem(`${NUVIO_STORE}1`, MAIN);
  localStorage.setItem(NUVIO_KEY, "1");
}

/** Subling's values that are someone's sign-in. A copy for another profile goes without them. */
export const SIGN_IN_KEYS = ["syncConfig", "syncState", "syncSettingsTs"];

/** Told when another profile may be the one in use. */
const SWITCHES = [
  "harbor:active-profile-changed",
  "harbor:nuvio-profile-changed",
  "harbor:account-provider-changed",
];
export function onOtherProfile(look: () => void): () => void {
  for (const name of SWITCHES) window.addEventListener(name, look);
  return () => {
    for (const name of SWITCHES) window.removeEventListener(name, look);
  };
}

const pair = (a: string, b: string) =>
  [a, b]
    .map((x) => x.toLowerCase())
    .sort()
    .join("|");
export const keptApart = (a: string, b: string): boolean => read()?.apart === pair(a, b);
export const keepApart = (a: string, b: string): void =>
  write({ ...(read() ?? { profile: sublingOwner() }), apart: pair(a, b) });

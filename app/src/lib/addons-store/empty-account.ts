import { activeProfileId, loadInstalled, type InstalledAddon } from "@/lib/addon-store";
import { COLLECTION_TIMEOUT_MS, getUserAddonsRaw } from "@/lib/addons";
import { readActiveStremioAuthKey, stremioAccountId } from "@/lib/auth";
import { durableSetItem } from "@/lib/durable-store";
import { getNuvioAccountId, isNuvioSignedIn } from "@/lib/nuvio/nuvio-client";
import {
  changeNuvioAddons,
  readCachedNuvioAddons,
  readNuvioAddonRows,
  resolveEffectiveNuvioAddonSlot,
} from "@/lib/nuvio/nuvio-sync";
import type { NuvioAddonItem } from "@/lib/nuvio/nuvio-types";
import { readHidden } from "./hidden-here";
import { moveDeviceAddonsToAccount } from "./move-to-account";
import { applyOrderToItems, hostOf, loadDisplayOrder } from "./reorder";

const ASKED_KEY = "harbor.addons.empty-asked.v1";
/** An account that has add-ons can answer that it is empty for a moment, so it is read again. */
export const SECOND_LOOK_MS = 20_000;

/** An account without add-ons, and the ones here that could go in it. Nothing is written yet. */
export type EmptyAccount = {
  key: string;
  names: string[];
  /** Still the same person, profile and account as when it was read. */
  current: () => boolean;
  /** The person said yes. False when the account could not be read or does not have them. */
  put: () => Promise<boolean>;
};

function readAsked(): string[] {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(ASKED_KEY) ?? "[]");
    return Array.isArray(held) ? held.filter((key) => typeof key === "string") : [];
  } catch {
    return [];
  }
}

/** Asked since the app started. Closing the app without an answer is no answer. */
const askedNow = new Set<string>();

export function noteOpened(key: string): void {
  askedNow.add(key);
}

export function noteAsked(key: string): void {
  durableSetItem(ASKED_KEY, JSON.stringify([...new Set([...readAsked(), key])]));
}

/** A yes that did not get through may be asked again. */
export function forgetAsked(key: string): void {
  askedNow.delete(key);
  durableSetItem(ASKED_KEY, JSON.stringify(readAsked().filter((held) => held !== key)));
}

type Candidate = EmptyAccount & { read: () => Promise<unknown[] | null> };

const nameOf = (a: InstalledAddon): string => a.manifest?.name ?? hostOf(a.transportUrl);

function stremioCandidate(authKey: string): Candidate {
  const profile = activeProfileId();
  const account = stremioAccountId(authKey);
  const hidden = readHidden(profile, account);
  const addons = applyOrderToItems(
    loadInstalled(profile).filter((a) => !hidden.includes(a.transportUrl)),
    loadDisplayOrder(),
  );
  const current = () => readActiveStremioAuthKey() === authKey && activeProfileId() === profile;
  return {
    key: `stremio:${account}`,
    names: addons.map(nameOf),
    current,
    read: () => getUserAddonsRaw(authKey, AbortSignal.timeout(COLLECTION_TIMEOUT_MS)),
    put: async () => {
      const result = await moveDeviceAddonsToAccount(authKey, addons, undefined, {
        emptyIsReal: true,
        wanted: current,
      });
      return result.ok && result.skipped.length === 0;
    },
  };
}

function nuvioCandidate(accountId: string): Candidate {
  const profile = activeProfileId();
  const slot = resolveEffectiveNuvioAddonSlot();
  const rows: NuvioAddonItem[] = [...readCachedNuvioAddons(slot, accountId)];
  for (const a of loadInstalled(profile)) {
    if (rows.some((row) => row.url === a.transportUrl)) continue;
    rows.push({ url: a.transportUrl, name: nameOf(a), enabled: true, sort_order: rows.length });
  }
  const current = () =>
    isNuvioSignedIn() && getNuvioAccountId() === accountId && activeProfileId() === profile;
  return {
    key: `nuvio:${accountId}:${slot}`,
    names: rows.map((row) => row.name || hostOf(row.url)),
    current,
    read: () => readNuvioAddonRows(slot),
    put: async () => {
      if (!current()) return false;
      return changeNuvioAddons(
        slot,
        (held) => {
          const added = rows.filter((row) => !held.some((h) => h.url === row.url));
          return [...held, ...added.map((row, i) => ({ ...row, sort_order: held.length + i }))];
        },
        accountId,
        { emptyIsReal: true },
      );
    },
  };
}

function candidate(): Candidate | null {
  const authKey = readActiveStremioAuthKey();
  if (authKey) return stremioCandidate(authKey);
  const accountId = isNuvioSignedIn() ? getNuvioAccountId() : null;
  return accountId && activeProfileId().startsWith("nuvio-") ? nuvioCandidate(accountId) : null;
}

/**
 * The account in use when it really answers, twice, that it has no add-ons while there are some
 * here. Null otherwise, and when the person was asked before (unless they ask for it themselves).
 */
export async function findEmptyAccount({
  waitMs = SECOND_LOOK_MS,
  again = false,
} = {}): Promise<EmptyAccount | null> {
  const found = candidate();
  if (!found || found.names.length === 0) return null;
  if (!again && (askedNow.has(found.key) || readAsked().includes(found.key))) return null;
  if ((await found.read())?.length !== 0) return null;
  await new Promise((done) => setTimeout(done, waitMs));
  if (!found.current() || (await found.read())?.length !== 0 || !found.current()) return null;
  return found;
}

import { safeFetch as fetch, safeFetchLocal } from "@/lib/safe-fetch";
import { isLocalNetworkUrl } from "@/lib/local-network";
import { isStremioKeySignedIn, readActiveStremioAuthKey, stremioAccountId } from "./auth";
import { changeUserAddons, type Addon } from "./addons";
import { activeProfileId as personHere } from "./active-profile-id";
import { durableSetItem } from "./durable-store";
import { borrows } from "./tv-link/borrowed";
import { rememberTakenOff, saveTakenOff, takenOff } from "./tv-link/own-gone";
import { addonKey } from "./tv-link/addon-key";
import {
  applyOrderToItems,
  loadDisplayOrder,
  replaceUrlsInOrder,
  saveDisplayOrder,
} from "./addons-store/reorder";
import { replaceInWholeOrder } from "./addons-store/whole-order";
import { hideHere, keepHidden } from "./addons-store/hidden-here";
import {
  ACCOUNT_ADDONS_READ,
  dropWaiting,
  holdChange,
  keepInAccount,
  readWaiting,
} from "./addons-store/waiting";

const PROFILES_KEY = "harbor.profiles.v1";

const STORAGE_KEY_PREFIX = "harbor.installed-addons.";
const LEGACY_STORAGE_KEY = "harbor.installed-addons";
const SEEDED_KEY = "harbor.addons.seeded.v1";
const DISABLED_KEY_PREFIX = "harbor.addons.disabled.";
const LEGACY_DISABLED_KEY = "harbor.addons.disabled";

const DEFAULT_ADDONS: Array<{ id: string; transportUrl: string }> = [];

function isNuvioProviderActive(): boolean {
  try {
    return (
      typeof localStorage !== "undefined" &&
      (localStorage.getItem("harbor.account-provider") === "nuvio" ||
        localStorage.getItem("harbor.settings.shared")?.includes('"accountProvider":"nuvio"') ===
          true)
    );
  } catch {
    return false;
  }
}

function getNuvioSlot(): number {
  try {
    const raw =
      localStorage.getItem("harbor.nuvio.state.v1") || localStorage.getItem("harbor.nuvio.state");
    if (raw) {
      const idx = JSON.parse(raw)?.activeProfileIndex;
      if (typeof idx === "number" && idx >= 1 && idx <= 6) return idx;
    }
  } catch {}
  return 1;
}

export function activeProfileId(): string {
  if (isNuvioProviderActive()) {
    return `nuvio-${getNuvioSlot()}`;
  }
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return "";
    const s = JSON.parse(raw) as {
      activeId?: string;
      profiles?: Array<{ id?: string; isPrimary?: boolean; shareStremioWith?: string | null }>;
    };
    const profiles = Array.isArray(s.profiles) ? s.profiles : [];
    const active = profiles.find((p) => p.id === s.activeId) ?? null;
    const own = active?.id ?? profiles.find((p) => p?.isPrimary)?.id ?? "";
    if (!own) return "";
    if (active && typeof active.shareStremioWith === "string" && active.shareStremioWith) {
      const shared = profiles.find((p) => p.id === active.shareStremioWith);
      if (shared?.id) return shared.id;
    }
    return own;
  } catch {
    return "";
  }
}

function primaryProfileId(): string {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    const s = raw
      ? (JSON.parse(raw) as { profiles?: Array<{ id?: string; isPrimary?: boolean }> })
      : null;
    const primary = s?.profiles?.find((p) => p?.isPrimary);
    return (primary && typeof primary.id === "string" && primary.id) || activeProfileId();
  } catch {
    return activeProfileId();
  }
}

function storeKey(kind: "installed" | "disabled", id = activeProfileId()): string {
  if (kind === "installed") return id ? STORAGE_KEY_PREFIX + id : LEGACY_STORAGE_KEY;
  return id ? DISABLED_KEY_PREFIX + id : LEGACY_DISABLED_KEY;
}

function migrateLegacy(): void {
  try {
    const pid = primaryProfileId();
    if (!pid) return;
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      const perKey = STORAGE_KEY_PREFIX + pid;
      if (!localStorage.getItem(perKey)) localStorage.setItem(perKey, legacy);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    }
    const legacyDisabled = localStorage.getItem(LEGACY_DISABLED_KEY);
    if (legacyDisabled) {
      const perKey = DISABLED_KEY_PREFIX + pid;
      if (!localStorage.getItem(perKey)) localStorage.setItem(perKey, legacyDisabled);
      localStorage.removeItem(LEGACY_DISABLED_KEY);
    }
  } catch {
    /* noop */
  }
}

export async function seedDefaultAddonsIfFirstRun(): Promise<void> {
  try {
    if (localStorage.getItem(SEEDED_KEY) === "1") return;
    if (loadInstalled().length > 0) {
      localStorage.setItem(SEEDED_KEY, "1");
      return;
    }
    for (const def of DEFAULT_ADDONS) {
      try {
        const manifest = await fetchManifestAt(def.transportUrl);
        const next = loadInstalled().filter((a) => a.transportUrl !== def.transportUrl);
        next.push({
          id: manifest.id || def.id,
          transportUrl: def.transportUrl,
          installedAt: Date.now(),
          manifest,
        });
        saveInstalled(next);
      } catch (e) {
        console.warn(`[addons] failed to seed ${def.id}`, e);
      }
    }
    localStorage.setItem(SEEDED_KEY, "1");
  } catch (e) {
    console.warn("[addons] seed default failed", e);
  }
}

function readAuthKey(): string | null {
  return readActiveStremioAuthKey();
}

/** Who asked for a change. Another profile can be open by the time it is made. */
type Owner = {
  profile: string;
  authKey: string | null;
  nuvio: { slot: number; accountId: string | null } | null;
};

async function whoAsks(): Promise<Owner> {
  if (!isNuvioProviderActive()) {
    return { profile: activeProfileId(), authKey: readAuthKey(), nuvio: null };
  }
  const [{ resolveEffectiveNuvioAddonSlot }, { getNuvioAccountId }] = await Promise.all([
    import("@/lib/nuvio/nuvio-sync"),
    import("@/lib/nuvio/nuvio-client"),
  ]);
  return {
    profile: activeProfileId(),
    authKey: null,
    nuvio: { slot: resolveEffectiveNuvioAddonSlot(), accountId: getNuvioAccountId() },
  };
}

function showAgain({ authKey, profile }: Owner, url: string): void {
  if (authKey) keepHidden(profile, stremioAccountId(authKey), (held) => held !== url);
}

async function pushToStremio(
  { authKey, profile }: Owner,
  addon: Addon,
  replacedUrls: string[] = [],
): Promise<boolean> {
  if (!authKey) return true;
  const account = stremioAccountId(authKey);
  const id = holdChange(profile, account, {
    url: addon.transportUrl,
    add: true,
    replaces: replacedUrls,
  });
  await sendWaiting(authKey, profile, new Map([[addon.transportUrl, addon]]));
  return !readWaiting(profile, account).some((change) => change.id === id);
}

/**
 * Sends the account the changes it does not have yet. An add-on only goes along when it is in
 * `ready`; the others keep waiting.
 */
async function sendWaiting(
  authKey: string,
  profile: string,
  ready: Map<string, Addon>,
): Promise<void> {
  const account = stremioAccountId(authKey);
  let sent: string[] = [];
  const done = await changeUserAddons(
    authKey,
    (current) => {
      const changes = readWaiting(profile, account).filter((c) => !c.add || ready.has(c.url));
      sent = changes.map((c) => c.id);
      return changes.reduce(
        (list, c) => withChange(list, c.url, c.replaces, c.add ? ready.get(c.url) : undefined),
        current,
      );
    },
    () => isStremioKeySignedIn(authKey),
  );
  if (done && sent.length > 0) dropWaiting(profile, account, sent);
}

// Matches by transport URL only: two installs of one manifest id (Torrentio with two debrid
// configs, say) are separate addons here and in Stremio. Removing every same-id entry would
// wipe the user's other instance off their account.
function withChange(list: Addon[], url: string, replaces: string[], addon?: Addon): Addon[] {
  const matches = (a: Addon) => a.transportUrl === url || replaces.includes(a.transportUrl);
  const at = list.findIndex(matches);
  if (at === -1) return addon ? [...list, addon] : list;
  const next = list.filter((a) => !matches(a));
  // Only matches come at or after `at`, so it is still the right place in `next`.
  if (addon) next.splice(at, 0, addon);
  return next;
}

/** The profile that took add-ons off, by the account that is still to be told. */
const unsentRemovals = new Map<string, string>();
/** Tells the accounts of what went as one of several. What one can't take now keeps waiting. */
export async function sendRemovals(): Promise<void> {
  const all = [...unsentRemovals];
  unsentRemovals.clear();
  for (const [authKey, profile] of all) await sendWaiting(authKey, profile, new Map());
}

let resending = false;
/** Sends what still waits for this profile's account, now that Stremio answers again. */
async function resendWaiting(): Promise<void> {
  const authKey = readAuthKey();
  if (!authKey || resending) return;
  const profile = activeProfileId();
  const account = stremioAccountId(authKey);
  const changes = readWaiting(profile, account);
  if (changes.length === 0) return;
  resending = true;
  try {
    const installed = new Map(loadInstalled().map((a) => [a.transportUrl, a]));
    // What the person has changed since, by any way, wins over what waited.
    const stale = changes.filter((c) => c.add !== installed.has(c.url));
    if (stale.length > 0) {
      dropWaiting(
        profile,
        account,
        stale.map((c) => c.id),
      );
    }
    const ready = new Map<string, Addon>();
    for (const { url, add } of changes) {
      const held = installed.get(url);
      if (!add || !held) continue;
      const manifest = await fetchManifestAt(url).catch(() => held.manifest);
      if (manifest) ready.set(url, { manifest, transportUrl: url });
    }
    if (ready.size > 0 || changes.some((c) => !c.add)) await sendWaiting(authKey, profile, ready);
  } finally {
    resending = false;
  }
}

if (typeof window !== "undefined") {
  for (const moment of [ACCOUNT_ADDONS_READ, "online"]) {
    window.addEventListener(moment, () => void resendWaiting().catch(() => {}));
  }
}

export type InstalledAddon = {
  id: string;
  transportUrl: string;
  installedAt: number;
  manifest?: Addon["manifest"];
};

const SLIM_MANIFEST_KEYS = [
  "id",
  "name",
  "version",
  "description",
  "logo",
  "background",
  "types",
  "idPrefixes",
  "resources",
  "catalogs",
  "behaviorHints",
] as const;

function slimManifest(manifest: Addon["manifest"] | undefined): Addon["manifest"] | undefined {
  if (!manifest) return undefined;
  const src = manifest as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of SLIM_MANIFEST_KEYS) {
    const v = src[k];
    if (v === undefined) continue;
    if (k === "description" && typeof v === "string") {
      out[k] = v.slice(0, 400);
      continue;
    }
    if (k === "logo" && typeof v === "string" && v.startsWith("data:")) {
      continue;
    }
    if (k === "background" && typeof v === "string" && v.startsWith("data:")) {
      continue;
    }
    if (k === "catalogs" && Array.isArray(v)) {
      out[k] = (v as Array<Record<string, unknown>>).map((c) => ({
        id: c.id,
        type: c.type,
        name: c.name,
        extraSupported: Array.isArray(c.extraSupported)
          ? c.extraSupported.filter((name): name is string => typeof name === "string")
          : undefined,
        extra: Array.isArray(c.extra)
          ? (c.extra as Array<Record<string, unknown>>).map((e) => ({
              name: e.name,
              isRequired: e.isRequired,
              options: Array.isArray(e.options)
                ? e.options.filter((option): option is string => typeof option === "string")
                : undefined,
            }))
          : undefined,
      }));
      continue;
    }
    out[k] = v;
  }
  return out as Addon["manifest"];
}

export function loadInstalled(profile?: string): InstalledAddon[] {
  migrateLegacy();
  const raw = localStorage.getItem(storeKey("installed", profile));
  if (!raw) return [];
  try {
    return JSON.parse(raw) as InstalledAddon[];
  } catch {
    return [];
  }
}

/** The add-ons `profile` has itself, whoever's it uses here. Null when they can't be read. */
export function readOwnAddons(profile: string): InstalledAddon[] | null {
  try {
    const held: unknown = JSON.parse(
      localStorage.getItem(storeKey("installed", profile || undefined)) ?? "[]",
    );
    return Array.isArray(held)
      ? held.filter((addon) => typeof addon?.transportUrl === "string")
      : null;
  } catch {
    return null;
  }
}

/** Who puts an add-on on while they use somebody else's, as those are not told as theirs. */
const guestHere = (): string | null => (borrows("account") ? personHere() : null);

/** It goes on the list of the person who put it on as well. */
function alsoOnOwnList(guest: string | null, addon: InstalledAddon, replaced: string[]): void {
  const held = guest && readOwnAddons(guest);
  // One that can't be read stays as it is.
  if (!guest || !held) return;
  const over = new Set([addon.transportUrl, ...replaced]);
  saveInstalled([...held.filter((one) => !over.has(one.transportUrl)), addon], guest);
  const { [addonKey(addon.transportUrl)]: _back, ...gone } = ownAddonsGone(guest);
  saveTakenOff(storeKey("installed", guest), gone);
}

/** What `profile` took off here while using somebody else's, and when: their devices hear of it. */
export const ownAddonsGone = (profile: string): Record<string, number> =>
  takenOff(storeKey("installed", profile));

/** The same for what they turned on or off, of the add-ons they have themselves. */
export const ownAddonsTurned = (profile: string): Record<string, number> =>
  takenOff(storeKey("disabled", profile));

/** Off the list `profile` has itself, whoever's it uses here. Answers what was on it. */
function offOwnList(profile: string, isGone: (addon: InstalledAddon) => boolean): string[] {
  const held = readOwnAddons(profile);
  const gone = held?.filter(isGone).map((addon) => addon.transportUrl) ?? [];
  if (!held || gone.length === 0) return [];
  saveInstalled(
    held.filter((addon) => !isGone(addon)),
    profile,
  );
  const disabled = loadDisabledAddons(profile);
  if (gone.filter((url) => disabled.delete(url)).length > 0) saveDisabledAddons(disabled, profile);
  return gone;
}

/** What another device of `profile` took off, or turned on or off, while somebody else's are here. */
export function changeOwnAddons(
  profile: string,
  isGone: (addon: InstalledAddon) => boolean,
  isOff: (addon: InstalledAddon) => boolean | undefined,
): void {
  offOwnList(profile, isGone);
  const disabled = loadDisabledAddons(profile);
  let changed = false;
  for (const addon of readOwnAddons(profile) ?? []) {
    const off = isOff(addon);
    if (off === undefined || off === disabled.has(addon.transportUrl)) continue;
    changed = true;
    if (off) disabled.add(addon.transportUrl);
    else disabled.delete(addon.transportUrl);
  }
  if (changed) saveDisabledAddons(disabled, profile);
}

/** Fired whenever this profile's addons, their order or which are off are written down. */
export const ADDON_LIST_SAVED = "harbor:addon-list-saved";
export function noteAddonListSaved(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ADDON_LIST_SAVED));
}

function saveInstalled(list: InstalledAddon[], profile = activeProfileId()) {
  const slim = list.map((a) => ({ ...a, manifest: slimManifest(a.manifest) }));
  try {
    durableSetItem(storeKey("installed", profile), JSON.stringify(slim));
  } catch (e) {
    if (e instanceof DOMException && (e.name === "QuotaExceededError" || e.code === 22)) {
      const stripped = list.map((a) => ({
        id: a.id,
        transportUrl: a.transportUrl,
        installedAt: a.installedAt,
      }));
      try {
        durableSetItem(storeKey("installed", profile), JSON.stringify(stripped));
      } catch (e2) {
        console.warn("[addons] localStorage still full after stripping manifests", e2);
      }
    } else {
      throw e;
    }
  }
  noteAddonListSaved();
}

export function reorderInstalled(urlSequence: string[]): void {
  const items = loadInstalled();
  if (items.length < 2) return;
  saveInstalled(applyOrderToItems(items, urlSequence));
}

function preserveOrderOnReplace(oldUrls: string[], newUrl: string, profile: string): void {
  let order = loadDisplayOrder();
  if (order.length === 0) {
    order = loadInstalled(profile).map((a) => a.transportUrl);
  }
  replaceInWholeOrder(oldUrls, newUrl);
  if (order.length === 0) return;
  saveDisplayOrder(replaceUrlsInOrder(order, oldUrls, newUrl));
}

export function loadDisabledAddons(profile?: string): Set<string> {
  migrateLegacy();
  try {
    const raw = localStorage.getItem(storeKey("disabled", profile));
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((u): u is string => typeof u === "string"));
  } catch {
    return new Set();
  }
}

function saveDisabledAddons(set: Set<string>, profile?: string): void {
  try {
    durableSetItem(storeKey("disabled", profile), JSON.stringify([...set]));
  } catch (e) {
    console.warn("[addons] couldn't persist disabled addons", e);
  }
  noteAddonListSaved();
}

// What the Nuvio account itself has switched off, maybe on another device. Not saved in this
// device's own marks: switched on again elsewhere, it has to come back here.
let offAtNuvio: ReadonlySet<string> = new Set();

export function noteOffAtNuvio(urls: Iterable<string>): void {
  offAtNuvio = new Set(urls);
}

function changeOffAtNuvio(url: string, off: boolean): void {
  if (offAtNuvio.has(url) === off) return;
  const next = new Set(offAtNuvio);
  if (off) next.add(url);
  else next.delete(url);
  offAtNuvio = next;
}

/** Everything that is off here, by this device's own marks or by the Nuvio account in use. */
export function switchedOffAddons(): Set<string> {
  const off = loadDisabledAddons();
  if (offAtNuvio.size > 0 && isNuvioProviderActive()) for (const url of offAtNuvio) off.add(url);
  return off;
}

export function isAddonEnabled(transportUrl: string): boolean {
  return !switchedOffAddons().has(transportUrl);
}

export function setAddonEnabled(transportUrl: string, enabled: boolean): void {
  const set = loadDisabledAddons();
  if (enabled) set.delete(transportUrl);
  else set.add(transportUrl);
  saveDisabledAddons(set);
  const guest = guestHere();
  if (guest && readOwnAddons(guest)?.some((addon) => addon.transportUrl === transportUrl)) {
    const own = loadDisabledAddons(guest);
    if (enabled) own.delete(transportUrl);
    else own.add(transportUrl);
    saveDisabledAddons(own, guest);
    rememberTakenOff(storeKey("disabled", guest), addonKey(transportUrl));
  }

  if (isNuvioProviderActive()) {
    changeOffAtNuvio(transportUrl, !enabled);
    import("@/lib/nuvio/nuvio-sync")
      .then(({ resolveEffectiveNuvioAddonSlot, changeNuvioAddons }) =>
        changeNuvioAddons(resolveEffectiveNuvioAddonSlot(), (current) =>
          current.map((a) => (a.url === transportUrl ? { ...a, enabled } : a)),
        ),
      )
      .catch(() => {});
  }
}

export function filterEnabled<T extends { transportUrl: string }>(items: T[]): T[] {
  const disabled = switchedOffAddons();
  if (disabled.size === 0) return items;
  return items.filter((a) => !disabled.has(a.transportUrl));
}

/** Nuvio switches an add-on on when it is installed again, so its mark here goes too. */
function switchOnInstalled(profile: string, url: string): void {
  changeOffAtNuvio(url, false);
  if (activeProfileId() !== profile) return;
  const disabled = loadDisabledAddons();
  if (disabled.delete(url)) saveDisabledAddons(disabled);
}

export function isInstalled(id: string): boolean {
  return loadInstalled().some((a) => a.id === id);
}

export function transportUrlFor(id: string): string | null {
  return loadInstalled().find((a) => a.id === id)?.transportUrl ?? null;
}

// Identifies an addon instance by host + base path, ignoring manifest.json /
// configure suffixes and query strings, so distinct manifests on the same host
// (e.g. /p/1/manifest.json vs /p/2/manifest.json) stay separate addons.
function transportBaseKey(url: string): string | null {
  try {
    const u = new URL(url);
    const path = u.pathname
      .replace(/\/manifest\.json$/i, "")
      .replace(/\/configure$/i, "")
      .replace(/\/+$/, "");
    return `${u.host.toLowerCase()}${path}`;
  } catch {
    return null;
  }
}

export function findHostnameMatch(transportUrl: string): InstalledAddon | null {
  const base = transportBaseKey(transportUrl);
  if (!base) return null;
  return loadInstalled().find((a) => transportBaseKey(a.transportUrl) === base) ?? null;
}

export type AddonUrlParse = { kind: "ok"; url: string } | { kind: "error"; message: string };

export function parseAddonUrl(input: string): AddonUrlParse {
  let raw = input.trim();
  if (!raw) return { kind: "error", message: "Paste a manifest URL or stremio:// link." };
  if (raw.startsWith("stremio://")) raw = "https://" + raw.slice("stremio://".length);
  raw = raw.replace(/\/#\/configure\/?$/, "");
  raw = raw.replace(/\/configure\/?$/, "");
  raw = raw.replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(raw)) {
    return { kind: "error", message: "URL must start with https:// or stremio://" };
  }
  if (!/manifest\.json(\?.*)?$/i.test(raw)) {
    raw = raw + "/manifest.json";
  }
  try {
    new URL(raw);
  } catch {
    return { kind: "error", message: "That doesn't look like a valid URL." };
  }
  return { kind: "ok", url: raw };
}

function validateManifest(
  m: unknown,
): { ok: true; manifest: Addon["manifest"] } | { ok: false; error: string } {
  if (!m || typeof m !== "object") return { ok: false, error: "Manifest is not a JSON object." };
  const obj = m as Record<string, unknown>;
  if (typeof obj.id !== "string" || obj.id.length === 0)
    return { ok: false, error: "Manifest is missing an `id`." };
  if (typeof obj.name !== "string" || obj.name.length === 0)
    return { ok: false, error: "Manifest is missing a `name`." };
  return { ok: true, manifest: obj as Addon["manifest"] };
}

const pendingManifests = new Map<string, Promise<Addon["manifest"]>>();
const manifestCooldowns = new Map<string, { until: number; error: Error }>();

export function fetchManifestAt(transportUrl: string): Promise<Addon["manifest"]> {
  const pending = pendingManifests.get(transportUrl);
  if (pending) return pending;
  const cooldown = manifestCooldowns.get(transportUrl);
  if (cooldown && cooldown.until > Date.now()) return Promise.reject(cooldown.error);
  manifestCooldowns.delete(transportUrl);
  const request = fetchManifestUncached(transportUrl).finally(() => {
    pendingManifests.delete(transportUrl);
  });
  pendingManifests.set(transportUrl, request);
  return request;
}

async function fetchManifestUncached(transportUrl: string): Promise<Addon["manifest"]> {
  // A self-hosted addon lives on loopback/LAN, which the guarded bridge fetch
  // rejects outright ("blocked internal target"). The URL came from the user, so
  // it may reach the local network — public URLs keep the DNS-rebinding guard.
  const doFetch = isLocalNetworkUrl(transportUrl) ? safeFetchLocal : fetch;
  const res = await doFetch(transportUrl, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    const error = new Error(`Manifest fetch failed (HTTP ${res.status}). Check the URL.`);
    if (res.status === 429) {
      // Profile switches and picker retries must honor the same server cooldown.
      const retryAfter = res.headers?.get("retry-after")?.trim();
      const seconds = retryAfter ? Number(retryAfter) : NaN;
      const until =
        Number.isFinite(seconds) && seconds >= 0
          ? Date.now() + seconds * 1000
          : retryAfter
            ? Date.parse(retryAfter)
            : NaN;
      manifestCooldowns.set(transportUrl, {
        until: Number.isFinite(until) && until > Date.now() ? until : Date.now() + 60_000,
        error,
      });
    }
    throw error;
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new Error("Response wasn't valid JSON. The URL may not be a Stremio manifest.");
  }
  const v = validateManifest(json);
  if (!v.ok) throw new Error(v.error);
  return v.manifest;
}

export type InstallResult = {
  addon: Addon;
  syncedToStremio: boolean;
  replaced: boolean;
};

export async function installAddon(id: string, transportUrl: string): Promise<Addon> {
  const guest = guestHere();
  const owner = await whoAsks();
  const manifest = await fetchManifestAt(transportUrl);
  const canonicalId = manifest.id || id;
  const before = loadInstalled(owner.profile);
  // Deduplicate by URL (re-installs) and, for a lone install, by ID (URL changed during
  // an update). With two instances already installed there is no way to tell which one
  // a new configuration is meant to replace, so it is added as another instance.
  const replaceSameId = before.filter((a) => a.id === canonicalId).length <= 1;
  const next = before.filter(
    (a) => a.transportUrl !== transportUrl && (!replaceSameId || a.id !== canonicalId),
  );
  const replaced = before.filter(
    (a) => a.transportUrl === transportUrl || (replaceSameId && a.id === canonicalId),
  );
  const replacedUrls = replaced.map((a) => a.transportUrl);
  if (replaced.length > 0) {
    preserveOrderOnReplace(replacedUrls, transportUrl, owner.profile);
  }
  const installed = { id: canonicalId, transportUrl, installedAt: Date.now(), manifest };
  saveInstalled([...next, installed], owner.profile);
  alsoOnOwnList(guest, installed, replacedUrls);
  const addon: Addon = { manifest, transportUrl };
  showAgain(owner, transportUrl);
  if (owner.nuvio) {
    const { slot, accountId } = owner.nuvio;
    switchOnInstalled(owner.profile, transportUrl);
    const { addAddonToNuvio, keepNuvioManifest } = await import("@/lib/nuvio/nuvio-sync");
    keepNuvioManifest(transportUrl, manifest);
    await addAddonToNuvio(
      slot,
      { url: transportUrl, name: manifest.name || canonicalId },
      accountId,
    );
    window.dispatchEvent(new CustomEvent("harbor:nuvio-addons-changed"));
  } else {
    await pushToStremio(owner, addon, replacedUrls);
  }
  return addon;
}

export async function installFromUrl(
  rawUrl: string,
  options: { replaceUrl?: string; newInstance?: boolean; fromSync?: boolean } = {},
): Promise<InstallResult> {
  const parsed = parseAddonUrl(rawUrl);
  if (parsed.kind === "error") throw new Error(parsed.message);
  const guest = options.fromSync ? null : guestHere();
  const owner = await whoAsks();
  const manifest = await fetchManifestAt(parsed.url);
  const id = manifest.id;
  const before = loadInstalled(owner.profile);
  const replaceUrl = options.replaceUrl !== parsed.url ? options.replaceUrl : undefined;
  // One manifest id can be installed more than once (Torrentio with two debrid
  // configs), so an install only replaces an entry when the caller says which one,
  // or when the exact same URL is being re-installed. A configure page hands back a
  // fresh URL for its existing instance, hence replaceUrl.
  const sameUrl = (a: InstalledAddon) => a.transportUrl === parsed.url;
  const sameReplaceUrl = (a: InstalledAddon) => replaceUrl != null && a.transportUrl === replaceUrl;
  const sameIdCount = before.filter((a) => a.id === id).length;
  // Without a replace context (a deep link, say) the id fallback is safe only when a
  // single instance exists; two copies give no way to tell which one was meant.
  const replaceSameId = options.newInstance !== true && replaceUrl == null && sameIdCount <= 1;
  const next = before.filter(
    (a) => !sameUrl(a) && !sameReplaceUrl(a) && (!replaceSameId || a.id !== id),
  );
  const replaced = before.filter(
    (a) => sameUrl(a) || sameReplaceUrl(a) || (replaceSameId && a.id === id),
  );
  const replacedUrls = replaced.map((a) => a.transportUrl);
  if (replaced.length > 0) {
    preserveOrderOnReplace(replacedUrls, parsed.url, owner.profile);
  }
  const installed = { id, transportUrl: parsed.url, installedAt: Date.now(), manifest };
  saveInstalled([...next, installed], owner.profile);
  alsoOnOwnList(guest, installed, replacedUrls);
  const addon: Addon = { manifest, transportUrl: parsed.url };
  showAgain(owner, parsed.url);
  // Only the device where the person did it writes to the account.
  if (options.fromSync) {
    if (owner.authKey) keepInAccount(owner.profile, stremioAccountId(owner.authKey), parsed.url);
    return { addon, syncedToStremio: false, replaced: replaced.length > 0 };
  }
  let synced = false;
  if (owner.nuvio) {
    const { slot, accountId } = owner.nuvio;
    switchOnInstalled(owner.profile, parsed.url);
    const { addAddonToNuvio, keepNuvioManifest } = await import("@/lib/nuvio/nuvio-sync");
    keepNuvioManifest(parsed.url, manifest);
    synced = await addAddonToNuvio(slot, { url: parsed.url, name: manifest.name || id }, accountId);
    window.dispatchEvent(new CustomEvent("harbor:nuvio-addons-changed"));
  } else {
    synced = await pushToStremio(owner, addon, replacedUrls);
  }
  return { addon, syncedToStremio: synced, replaced: replaced.length > 0 };
}

/** It is still there after all. The message is a sentence to translate. */
export class NotRemovedError extends Error {}

/**
 * Takes an add-on off. One that another device took off (`fromSync`) only goes here: the account
 * is changed by the device where the person did it, and this may be an older app's mistake.
 * `oneOfSeveral` leaves the Stremio account to `sendRemovals`, which changes it once for them all.
 * `elsewhere`: another profile's account, or the other service, has it too and keeps it. What this
 * profile has of it goes, and `NotRemovedError` says that the add-on is still there.
 */
export async function uninstallAddon(
  id: string,
  transportUrl?: string,
  options: { fromSync?: boolean; oneOfSeveral?: boolean; elsewhere?: boolean } = {},
): Promise<void> {
  if (options.elsewhere) {
    await uninstallAddon(id, transportUrl).catch((e) => {
      // Trying again wouldn't take it off the other account either.
      if (!(e instanceof NotRemovedError)) throw e;
    });
    throw new NotRemovedError("It belongs to another account that this profile can't change.");
  }
  const guest = options.fromSync ? null : guestHere();
  const removed = transportUrl
    ? loadInstalled().filter((a) => a.transportUrl === transportUrl)
    : loadInstalled().filter((a) => a.id === id);
  const next = transportUrl
    ? loadInstalled().filter((a) => a.transportUrl !== transportUrl)
    : loadInstalled().filter((a) => a.id !== id);
  saveInstalled(next);
  if (removed.length > 0) {
    const disabled = loadDisabledAddons();
    let touched = false;
    for (const a of removed) if (disabled.delete(a.transportUrl)) touched = true;
    if (touched) saveDisabledAddons(disabled);
  }
  if (guest)
    for (const url of offOwnList(guest, (a) =>
      transportUrl ? a.transportUrl === transportUrl : a.id === id,
    ))
      rememberTakenOff(storeKey("installed", guest), addonKey(url));
  if (options.fromSync) {
    const authKey = isNuvioProviderActive() ? null : readAuthKey();
    if (!authKey) return;
    const account = stremioAccountId(authKey);
    for (const a of removed) hideHere(activeProfileId(), account, a.transportUrl);
    return;
  }
  const targetUrl = transportUrl || (removed[0]?.transportUrl ?? null);
  if (isNuvioProviderActive()) {
    if (targetUrl) {
      const [{ resolveEffectiveNuvioAddonSlot, deleteAddonFromNuvio }, { isNuvioSignedIn }] =
        await Promise.all([import("@/lib/nuvio/nuvio-sync"), import("@/lib/nuvio/nuvio-client")]);
      const slot = resolveEffectiveNuvioAddonSlot();
      const gone = await deleteAddonFromNuvio(slot, targetUrl);
      window.dispatchEvent(new CustomEvent("harbor:nuvio-addons-changed"));
      if (!gone && isNuvioSignedIn()) throw new NotRemovedError("Couldn't remove. Try again.");
    }
  } else {
    const authKey = readAuthKey();
    if (!authKey) return;
    // Held first, so a removal the account can't take now still reaches it later.
    const profile = activeProfileId();
    const account = stremioAccountId(authKey);
    for (const url of transportUrl ? [transportUrl] : removed.map((a) => a.transportUrl)) {
      holdChange(profile, account, { url, add: false });
    }
    if (transportUrl && options.oneOfSeveral) {
      unsentRemovals.set(authKey, profile);
      return;
    }
    await sendWaiting(authKey, profile, new Map());
    if (transportUrl) return;
    await changeUserAddons(
      authKey,
      (current) => {
        const kept = current.filter((a) => a.manifest?.id !== id);
        return kept.length === current.length ? current : kept;
      },
      () => isStremioKeySignedIn(authKey),
    );
  }
}

/** Everything installed, the switched-off ones included: rows and streams use `filterEnabled`. */
export async function fetchInstalledAddons(): Promise<Addon[]> {
  if (isNuvioProviderActive()) {
    try {
      const { fetchNuvioAddons } = await import("@/lib/nuvio/nuvio-sync");
      const nuvioList = await fetchNuvioAddons(undefined, { withOff: true }).catch(
        () => [] as Addon[],
      );
      if (nuvioList.length > 0) return nuvioList;
    } catch {}
  }
  const profile = activeProfileId();
  const list = loadInstalled(profile);
  if (list.length === 0) return [];
  const tasks = list.map(async (entry): Promise<Addon | null> => {
    if (entry.manifest) {
      return { manifest: entry.manifest, transportUrl: entry.transportUrl };
    }
    try {
      const manifest = await fetchManifestAt(entry.transportUrl);
      const updated = loadInstalled(profile).map((e) =>
        e.transportUrl === entry.transportUrl ? { ...e, manifest } : e,
      );
      saveInstalled(updated, profile);
      return { manifest, transportUrl: entry.transportUrl };
    } catch {
      return null;
    }
  });
  const results = await Promise.all(tasks);
  return results.filter((a): a is Addon => a !== null);
}

export function manifestToConfigureUrl(transportUrl: string): string {
  return transportUrl.replace(/manifest\.json(\?.*)?$/i, "configure");
}

export function manifestToShareUrl(
  transportUrl: string,
  scheme: "https" | "stremio" = "https",
): string {
  if (scheme === "stremio") {
    return transportUrl.replace(/^https?:\/\//i, "stremio://");
  }
  return transportUrl;
}

export function cometConfigFor(debridService: string, apiKey: string): string {
  const settings = {
    maxResultsPerResolution: 0,
    maxSize: 0,
    cachedOnly: false,
    sortCachedUncachedTogether: false,
    removeTrash: true,
    resultFormat: ["all"],
    debridServices: [{ service: debridService, apiKey: apiKey.trim() }],
    enableTorrent: true,
    deduplicateStreams: true,
    scrapeDebridAccountTorrents: false,
    debridStreamProxyPassword: "",
    languages: { required: [], allowed: [], exclude: [], preferred: [] },
    resolutions: {},
    options: {
      remove_ranks_under: -10000000000,
      allow_english_in_languages: false,
      remove_unknown_languages: false,
    },
  };
  return btoa(JSON.stringify(settings));
}

export function cometUrlFor(debridService: string, apiKey: string): string {
  const b64 = cometConfigFor(debridService, apiKey);
  return `https://comet.elfhosted.com/${b64}/manifest.json`;
}

export const COMET_ID = "comet.elfhosted.com";

export function cometKeyFromUrl(transportUrl: string): { service: string; apiKey: string } | null {
  const m = transportUrl.match(/comet\.elfhosted\.com\/([^/]+)\/manifest\.json/);
  if (!m) return null;
  try {
    const json = JSON.parse(atob(m[1]));
    const svc = json?.debridServices?.[0];
    if (!svc?.service || !svc?.apiKey) return null;
    return { service: svc.service, apiKey: svc.apiKey };
  } catch {
    return null;
  }
}

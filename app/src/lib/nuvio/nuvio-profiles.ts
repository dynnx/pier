/**
 * Nuvio Cloud Profiles RPC Client
 * Matches the canonical Supabase PostgREST RPC architecture in NuvioMobile.
 */

import {
  askParentToSwitch,
  nuvioKidKey,
  nuvioKidLock,
  NUVIO_PROFILE_GONE,
  type SwitchOptions,
} from "@/lib/kid-lock";
import { forgetTries, holdTries, keepTries, noteTry, triesWait } from "@/lib/pin-tries";
import {
  nuvioFetch,
  loadNuvioState,
  saveNuvioState,
  isNuvioChild,
  withGrownUp,
  isNuvioSignedIn,
  getNuvioAccountId,
} from "./nuvio-client";
import { leaveAsks, type GrownUpPin } from "@/lib/grown-up-pin";
import { safeFetch } from "@/lib/safe-fetch";
import { pushAvatarToEcosystem } from "@/lib/account/avatar-sync";
import {
  fetchNuvioAddons,
  nuvioListsOf,
  swapNuvioProfileCloudData,
  pullWatchedItemsFromNuvio,
  pullWatchProgressSnapshotFromNuvio,
  getWatchProgressKey,
  getWatchedItemsKey,
  getDismissedNextUpStorageKey,
  getNuvioAddonsCacheKey,
  getPendingSyncKey,
  readCachedNuvioAddons,
  readNuvioAddonRows,
  remapPendingChangesProfileId,
  writeCachedNuvioAddons,
} from "./nuvio-sync";
import {
  flushNuvioLibraryMutations,
  forgetNuvioLibraryCursor,
  nuvioLibraryKeys,
  readWholeNuvioLibrary,
  writeCachedNuvioLibrary,
} from "./nuvio-library";
import { getPlaybackItemsKey } from "./nuvio-playback";
import {
  beginHandover,
  endHandover,
  finishNuvioHandover,
  noteHandover,
  onlyHandover,
  undoHandover,
  type HandoverPin,
} from "./nuvio-handover";
import { leaveNuvioLibrary, swapNuvioLibraries } from "@/lib/music/first-library";
import { forgetMet, swapMet } from "@/lib/subling/met";
import { ofNuvio } from "@/lib/subling/nuvio-words";
import { NUVIO_STORE } from "@/lib/subling/owner";
import { hashNuvioPin, NUVIO_PIN_KDF, verifyNuvioPinHash } from "./pin-hash";
import { settleNuvioKeptPins } from "./kept-pin";
import type {
  NuvioProfile,
  ProfilePushPayload,
  PinVerifyResult,
  AvatarCatalogItem,
} from "./nuvio-types";

export const MAX_NUVIO_PROFILES = 6;

import DEFAULT_AVATAR_CATALOG from "./nuvio-avatar-catalog-data.json";

export const NUVIO_PROFILE_COLORS = [
  "#1E88E5",
  "#E53935",
  "#43A047",
  "#FB8C00",
  "#8E24AA",
  "#00ACC1",
  "#F4511E",
  "#3949AB",
  "#C0CA33",
  "#D81B60",
  "#00897B",
  "#5E35B1",
  "#7CB342",
  "#039BE5",
  "#FFB300",
  "#6D4C41",
];

const AVATAR_CATALOG_STORAGE_KEY = "harbor.nuvio.avatar_catalog";

function loadInitialAvatarCatalog(): AvatarCatalogItem[] {
  if (typeof window !== "undefined") {
    try {
      const stored = localStorage.getItem(AVATAR_CATALOG_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
  }
  return (DEFAULT_AVATAR_CATALOG as AvatarCatalogItem[]) || [];
}

let catalogCache: AvatarCatalogItem[] = loadInitialAvatarCatalog();

export function setAvatarCatalogCache(items: AvatarCatalogItem[]): void {
  catalogCache = items;
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(AVATAR_CATALOG_STORAGE_KEY, JSON.stringify(items));
    } catch {}
  }
}

export function getAvatarCatalogCache(): AvatarCatalogItem[] {
  return catalogCache;
}

export function getNuvioAvatarUrl(storagePathOrUrl: string | null | undefined): string | null {
  if (!storagePathOrUrl) return null;
  const cleaned = storagePathOrUrl.trim();
  if (!cleaned) return null;
  if (cleaned.startsWith("http://") || cleaned.startsWith("https://")) {
    return cleaned;
  }
  return `https://api.nuvio.tv/storage/v1/object/public/avatars/${cleaned}`;
}

export function resolveNuvioAvatar(
  profile: NuvioProfile | null | undefined,
  catalog?: AvatarCatalogItem[],
): string | null {
  if (!profile) return null;
  try {
    const kidRaw = localStorage.getItem(nuvioKidKey(profile.profile_index));
    if (kidRaw) {
      const parsed = JSON.parse(kidRaw);
      if (parsed?.avatar) return parsed.avatar;
    }
  } catch {}
  const url = profile.avatar_url?.trim();
  if (
    url &&
    (url.startsWith("http://") ||
      url.startsWith("https://") ||
      url.startsWith("/") ||
      url.startsWith("data:"))
  ) {
    return url;
  }
  const avatarId = profile.avatar_id?.trim();
  if (avatarId) {
    const list = catalog && catalog.length > 0 ? catalog : catalogCache;
    const matched =
      list.find((item) => item.id === avatarId) ||
      (DEFAULT_AVATAR_CATALOG as AvatarCatalogItem[]).find((item) => item.id === avatarId);
    if (matched?.storage_path) {
      return getNuvioAvatarUrl(matched.storage_path);
    }
    if (avatarId.includes("/") || avatarId.endsWith(".png") || avatarId.endsWith(".webp")) {
      return getNuvioAvatarUrl(avatarId);
    }
    return getNuvioAvatarUrl(avatarId);
  }
  try {
    const local = localStorage.getItem(`harbor.nuvio.local-avatar.${profile.profile_index}`);
    if (local?.trim()) return local.trim();
  } catch {}
  return null;
}

/** Null when the profiles could not be read, which is not the same as having none. */
export async function readNuvioRoster(): Promise<NuvioProfile[] | null> {
  const accountId = getNuvioAccountId();
  if (!isNuvioSignedIn() || !accountId) return null;
  try {
    const res = await nuvioFetch("/rest/v1/rpc/sync_pull_profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (!res.ok) {
      console.warn("[nuvio] sync_pull_profiles returned status", res.status);
      return null;
    }
    const data: unknown = await res.json();
    if (!isNuvioSignedIn() || getNuvioAccountId() !== accountId) return null;
    return Array.isArray(data) ? (data as NuvioProfile[]) : null;
  } catch (err) {
    console.warn("[nuvio] failed to read profiles", err);
    return null;
  }
}

/** After the open profile was deleted: Pier asks who is next, unless it held nothing back. */
function tellActiveGone(before: NuvioProfile[], slot: number, next: NuvioProfile | undefined) {
  const gone = before.find((p) => p.profile_index === slot);
  if (!gone || gone.profile_index === next?.profile_index) return;
  // A child can be one by Nuvio's word or by Pier's own setting.
  const child = gone.is_kids || localStorage.getItem(`harbor.nuvio.kid.${slot}`) !== null;
  if (child || next?.pin_enabled) window.dispatchEvent(new CustomEvent(NUVIO_PROFILE_GONE));
}

/** The PINs of these grown-ups that this device can check by itself. */
const grownUpPinsHere = (profiles: NuvioProfile[]) =>
  profiles.flatMap((one) => {
    const passwordHash =
      one.pin_enabled && !isNuvioChild(one) ? getCachedNuvioPinHash(one.profile_index) : null;
    return passwordHash ? [{ slot: one.profile_index, name: one.name, passwordHash }] : [];
  });

/** What Pier kept here about a slot, once the profile in it is gone. */
function forgetSlot(slot: number): void {
  forgetNuvioPin(slot);
  leaveNuvioLibrary(slot);
  void forgetMet(ofNuvio(`nuvio-${slot}`));
  try {
    localStorage.removeItem(nuvioKidKey(slot));
    localStorage.removeItem(`harbor.nuvio.locked-tabs.${slot}`);
    localStorage.removeItem(`harbor.letterboxd.session.v1.nuvio-${slot}`);
    localStorage.removeItem(`harbor.year-in-review.v1.nuvio-${slot}`);
    // The first one can't be deleted, only missing from an answer.
    if (slot !== 1) localStorage.removeItem(`${NUVIO_STORE}${slot}`);
    sessionStorage.removeItem(`harbor.nuvio.unlocked.${slot}`);
  } catch {}
}

/**
 * Pulls all profiles for the authenticated Nuvio user from Supabase.
 */
export async function pullNuvioProfiles(): Promise<NuvioProfile[]> {
  if (!isNuvioSignedIn()) return [];
  await finishNuvioHandover();

  try {
    const data = await readNuvioRoster();
    if (!data) return loadNuvioState().profiles;
    if (Array.isArray(data)) {
      const sorted = [...data].sort((a, b) => a.profile_index - b.profile_index);
      // Before anything about them changes here.
      const pins = grownUpPinsHere(loadNuvioState().profiles);
      const merged = sorted.map((p) => {
        // Turned off in Pier over Nuvio's word, which has changed since: the next one counts again.
        if (!p.is_kids && localStorage.getItem(nuvioKidKey(p.profile_index)) === "false")
          localStorage.removeItem(nuvioKidKey(p.profile_index));
        if (!p.avatar_url && !p.avatar_id) {
          try {
            const local = localStorage.getItem(`harbor.nuvio.local-avatar.${p.profile_index}`);
            if (local?.trim()) return { ...p, avatar_url: local.trim() };
          } catch {}
        } else if (p.avatar_url?.trim()) {
          try {
            localStorage.setItem(
              `harbor.nuvio.local-avatar.${p.profile_index}`,
              p.avatar_url.trim(),
            );
          } catch {}
        }
        return p;
      });
      const state = loadNuvioState();
      // Ensure activeProfileIndex is valid
      const activeIdx = withGrownUp(merged).some(
        (p) => p.profile_index === state.activeProfileIndex,
      )
        ? state.activeProfileIndex
        : (merged[0]?.profile_index ?? 1);

      // Before anybody is told: whatever asks for a PIN looks there at once.
      if (merged.length > 0) settleNuvioKeptPins(merged, pins);
      saveNuvioState({
        ...state,
        profiles: merged,
        activeProfileIndex: activeIdx,
        lastSyncedAt: Date.now(),
      });
      window.dispatchEvent(new CustomEvent("harbor:nuvio-profiles-updated", { detail: merged }));
      tellActiveGone(
        state.profiles,
        state.activeProfileIndex,
        merged.find((p) => p.profile_index === activeIdx),
      );
      // A slot emptied elsewhere must not lock whoever gets it next. An empty answer proves nothing.
      if (merged.length > 0)
        for (const { profile_index: slot } of state.profiles)
          if (!merged.some((p) => p.profile_index === slot)) forgetSlot(slot);
      return merged;
    }
    return [];
  } catch (err) {
    console.error("[nuvio] failed to pull profiles", err);
    return loadNuvioState().profiles;
  }
}

/**
 * Pushes updated profile payload list to Nuvio using `sync_push_profiles`. Nuvio drops every
 * profile the list leaves out, so the ones it has now are read first and kept, except
 * `removed`. When they can't be read nothing is sent, unless `known` still says what they are.
 */
export async function pushNuvioProfiles(
  payloads: ProfilePushPayload[],
  { removed = [], known }: { removed?: number[]; known?: NuvioProfile[] } = {},
): Promise<boolean> {
  if (!isNuvioSignedIn()) {
    console.warn("[nuvio] pushNuvioProfiles: user is not signed in to Nuvio");
    return false;
  }
  if (!payloads || payloads.length === 0) {
    console.warn("[nuvio] pushNuvioProfiles: payloads array is empty");
    return false;
  }

  const accountId = getNuvioAccountId();
  const roster = (await readNuvioRoster()) ?? known;
  if (!roster || getNuvioAccountId() !== accountId) {
    console.warn("[nuvio] pushNuvioProfiles: the current profiles could not be read");
    return false;
  }
  const given = new Set([...removed, ...payloads.map((p) => p.profile_index)]);
  const others = roster.filter((p) => !given.has(p.profile_index));

  const cleanPayloads = [...payloads, ...(others as ProfilePushPayload[])].map((p) => {
    let avatarUrl = (p.avatar_url ?? p.avatarUrl)?.trim() || null;
    if (
      avatarUrl &&
      (avatarUrl.startsWith("data:") || avatarUrl.length > 2048 || !avatarUrl.startsWith("http"))
    ) {
      avatarUrl = null;
    }
    let avatarId = (p.avatar_id ?? p.avatarId)?.trim() || null;
    if (avatarUrl) {
      avatarId = null;
    }
    const color = p.avatar_color_hex ?? p.avatarColorHex ?? "#1E88E5";

    return {
      profile_index: p.profile_index,
      name: (p.name || `Profile ${p.profile_index}`).trim(),
      avatar_color_hex: color,
      uses_primary_addons: Boolean(p.uses_primary_addons),
      uses_primary_plugins: Boolean(p.uses_primary_plugins),
      avatar_id: avatarId,
      avatar_url: avatarUrl,
      profile_background_id: p.profile_background_id || null,
      profile_background_url: p.profile_background_url || null,
      pin_enabled: Boolean(p.pin_enabled),
    };
  });

  const clientId = "harbor-desktop-sync-client-01";

  try {
    // 1. Try standard Nuvio signature (p_client_max_profiles, p_profiles, p_origin_client_id)
    let res = await nuvioFetch("/rest/v1/rpc/sync_push_profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_client_max_profiles: MAX_NUVIO_PROFILES,
        p_profiles: cleanPayloads,
        p_origin_client_id: clientId,
      }),
    });

    // 2. If 404 or 400 (function not found with p_origin_client_id in PostgREST), try without origin client id
    if (!res.ok && (res.status === 404 || res.status === 400)) {
      console.warn(
        "[nuvio] sync_push_profiles returned status",
        res.status,
        ", retrying without p_origin_client_id...",
      );
      res = await nuvioFetch("/rest/v1/rpc/sync_push_profiles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_client_max_profiles: MAX_NUVIO_PROFILES,
          p_profiles: cleanPayloads,
        }),
      });
    }

    if (res.ok) {
      await pullNuvioProfiles();
      return true;
    }

    const errJson = await res.json().catch(() => null);
    const errText =
      errJson?.message || errJson?.hint || errJson?.details || (await res.text().catch(() => ""));
    console.error(
      "[nuvio] sync_push_profiles failed:",
      res.status,
      errText,
      "Payload sent:",
      cleanPayloads,
    );
    return false;
  } catch (err) {
    console.error("[nuvio] failed to push profiles", err);
    return false;
  }
}

const NUVIO_AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const NUVIO_AVATAR_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

async function uploadAvatarToPublicHost(blob: Blob, filename: string): Promise<string | null> {
  try {
    const fd = new FormData();
    fd.append("reqtype", "fileupload");
    fd.append("fileToUpload", blob, filename);
    const res = await safeFetch("https://catbox.moe/user/api.php", {
      method: "POST",
      body: fd,
    });
    if (res.ok) {
      const text = (await res.text()).trim();
      if (text.startsWith("http://") || text.startsWith("https://")) return text;
    }
  } catch (err) {
    console.warn("[nuvio] Catbox avatar upload failed, trying tmpfiles", err);
  }

  try {
    const fd = new FormData();
    fd.append("file", blob, filename);
    const res = await safeFetch("https://tmpfiles.org/api/v1/upload", {
      method: "POST",
      body: fd,
    });
    if (res.ok) {
      const json = (await res.json()) as { status?: string; data?: { url?: string } };
      if (json?.status === "success" && json.data?.url) {
        return json.data.url.replace("tmpfiles.org/", "tmpfiles.org/dl/");
      }
    }
  } catch (err) {
    console.warn("[nuvio] Tmpfiles avatar upload failed, trying freeimage", err);
  }

  try {
    const fd = new FormData();
    fd.append("key", "6d207e02198a847aa98d0a2a901485a5");
    fd.append("action", "upload");
    fd.append("source", blob, filename);
    const res = await safeFetch("https://freeimage.host/api/1/upload", {
      method: "POST",
      body: fd,
    });
    if (res.ok) {
      const data = (await res.json()) as { image?: { url?: string } };
      const uploadedUrl = data?.image?.url;
      if (
        uploadedUrl &&
        (uploadedUrl.startsWith("http://") || uploadedUrl.startsWith("https://"))
      ) {
        return uploadedUrl;
      }
    }
  } catch (err) {
    console.warn("[nuvio] Freeimage avatar upload failed", err);
  }

  return null;
}

/**
 * Uploads a custom avatar (Base64 data URL, local path, or Blob) to Nuvio Storage,
 * falling back to the public image hosts when storage rejects it. External http(s)
 * URLs are passed through unchanged; binary uploads must be a supported image type
 * and stay within the size limit.
 */
export async function uploadNuvioCustomAvatar(
  input: string | Blob,
  profileIndex: number,
): Promise<string | null> {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      try {
        const parsed = new URL(trimmed);
        if (
          (parsed.protocol === "https:" || parsed.protocol === "http:") &&
          trimmed.length <= 2048
        ) {
          return trimmed;
        }
      } catch {}
      return null;
    }
  }

  const timestamp = Date.now();
  let blob: Blob | null = null;

  if (typeof input === "string") {
    if (input.startsWith("data:") && !input.startsWith("data:image/")) return null;
    if (input.startsWith("data:")) {
      const match = input.match(/^data:image\/([a-zA-Z0-9+]+);base64,/);
      try {
        const res = await fetch(input);
        blob = await res.blob();
      } catch {
        try {
          const base64Data = input.split(",")[1];
          const byteCharacters = atob(base64Data);
          const byteNumbers = new Uint8Array(byteCharacters.length);
          for (let i = 0; i < byteCharacters.length; i++) {
            byteNumbers[i] = byteCharacters.charCodeAt(i);
          }
          blob = new Blob([byteNumbers], { type: match ? `image/${match[1]}` : "image/webp" });
        } catch {}
      }
    } else if (input.startsWith("/")) {
      try {
        const fullUrl =
          typeof window !== "undefined" && window.location?.origin
            ? `${window.location.origin}${input}`
            : input;
        const res = await fetch(fullUrl);
        blob = await res.blob();
      } catch {
        try {
          const res = await fetch(input);
          blob = await res.blob();
        } catch {}
      }
    }
  } else if (input instanceof Blob) {
    blob = input;
  }

  if (!blob) return null;

  const contentType = blob.type.toLowerCase().split(";")[0];
  if (!NUVIO_AVATAR_TYPES.has(contentType)) {
    console.warn("[nuvio] Avatar rejected: unsupported image type", contentType || "(none)");
    return null;
  }
  if (blob.size <= 0 || blob.size > NUVIO_AVATAR_MAX_BYTES) {
    console.warn("[nuvio] Avatar rejected: size", blob.size);
    return null;
  }

  const extension = contentType.includes("png")
    ? "png"
    : contentType.includes("jpeg")
      ? "jpg"
      : "webp";
  const filename = `avatar_p${profileIndex}-${timestamp}.${extension}`;
  const accountId = getNuvioAccountId();
  if (accountId) {
    const storagePath = `custom/${accountId}/${filename}`;
    try {
      const res = await nuvioFetch(`/storage/v1/object/avatars/${storagePath}`, {
        method: "POST",
        headers: {
          "Content-Type": contentType,
          "cache-control": "3600",
          "x-upsert": "true",
        },
        body: blob,
      });
      if (res.ok) {
        return `https://api.nuvio.tv/storage/v1/object/public/avatars/${storagePath}`;
      }
      console.warn("[nuvio] Nuvio Storage avatar upload rejected:", res.status);
    } catch (err) {
      console.warn("[nuvio] Nuvio Storage avatar upload failed", err);
    }
  }

  console.warn("[nuvio] Avatar upload fell back to a public image host");
  return uploadAvatarToPublicHost(blob, filename);
}

/**
 * Creates a new Nuvio profile slot (up to MAX_NUVIO_PROFILES).
 * Answers with the slot it got, or null when Nuvio did not take it.
 */
export async function createNuvioProfile(opts: {
  name: string;
  avatarColorHex?: string;
  avatarId?: string | null;
  avatarUrl?: string | null;
  usesPrimaryAddons?: boolean;
  profileIndex?: number;
}): Promise<number | null> {
  // The place is picked from what Nuvio has now, or it could be another device's new profile.
  const existing = await readNuvioRoster();
  const state = loadNuvioState();
  // An empty answer while profiles are known here is more likely a bad one.
  if (!existing || (existing.length === 0 && state.profiles?.length > 0)) return null;
  if (existing.length >= MAX_NUVIO_PROFILES) {
    return null;
  }

  const existingIndices = new Set(existing.map((p) => p.profile_index));
  let nextIndex =
    opts.profileIndex &&
    !existingIndices.has(opts.profileIndex) &&
    opts.profileIndex >= 1 &&
    opts.profileIndex <= MAX_NUVIO_PROFILES
      ? opts.profileIndex
      : 1;
  while (nextIndex <= MAX_NUVIO_PROFILES && existingIndices.has(nextIndex)) {
    nextIndex++;
  }
  if (nextIndex > MAX_NUVIO_PROFILES) return null;

  let avatarUrl = opts.avatarUrl?.trim() || null;
  let avatarId = opts.avatarId ?? null;
  if (avatarUrl) {
    try {
      localStorage.setItem(`harbor.nuvio.local-avatar.${nextIndex}`, avatarUrl);
    } catch {}
  }
  if (avatarUrl && (avatarUrl.startsWith("data:") || avatarUrl.startsWith("/"))) {
    const uploaded = await uploadNuvioCustomAvatar(avatarUrl, nextIndex);
    if (uploaded) {
      avatarUrl = uploaded;
      avatarId = null;
      try {
        localStorage.setItem(`harbor.nuvio.local-avatar.${nextIndex}`, uploaded);
      } catch {}
    }
    if (nextIndex === 1 && avatarUrl) {
      void pushAvatarToEcosystem(avatarUrl);
    }
  }

  const payloads: ProfilePushPayload[] = existing.map((p) => ({
    profile_index: p.profile_index,
    name: p.name,
    avatar_color_hex: p.avatar_color_hex || "#1E88E5",
    uses_primary_addons: Boolean(p.uses_primary_addons),
    uses_primary_plugins: Boolean(p.uses_primary_plugins),
    avatar_id: p.avatar_id ?? null,
    avatar_url: p.avatar_url ?? null,
    profile_background_id: p.profile_background_id ?? null,
    profile_background_url: p.profile_background_url ?? null,
  }));

  payloads.push({
    profile_index: nextIndex,
    name: opts.name.trim() || `Profile ${nextIndex}`,
    avatar_color_hex:
      opts.avatarColorHex || NUVIO_PROFILE_COLORS[(nextIndex - 1) % NUVIO_PROFILE_COLORS.length],
    uses_primary_addons: Boolean(opts.usesPrimaryAddons),
    uses_primary_plugins: false,
    avatar_id: avatarId,
    avatar_url: avatarUrl,
  });

  // OPTIMISTIC LOCAL UPDATE: Immediately add to local state for 0ms latency
  const newProfile: NuvioProfile = {
    id: `temp-${nextIndex}`,
    user_id: state.session?.user?.id || existing[0]?.user_id || "",
    profile_index: nextIndex,
    name: opts.name.trim() || `Profile ${nextIndex}`,
    avatar_color_hex:
      opts.avatarColorHex || NUVIO_PROFILE_COLORS[(nextIndex - 1) % NUVIO_PROFILE_COLORS.length],
    uses_primary_addons: Boolean(opts.usesPrimaryAddons),
    uses_primary_plugins: false,
    avatar_id: avatarId,
    avatar_url: avatarUrl,
    pin_enabled: false,
    is_kids: false,
    created_at: new Date().toISOString(),
  };
  const updatedProfiles = [...existing.filter((p) => p.profile_index !== nextIndex), newProfile];
  updatedProfiles.sort((a, b) => a.profile_index - b.profile_index);
  saveNuvioState({ ...state, profiles: updatedProfiles });
  window.dispatchEvent(
    new CustomEvent("harbor:nuvio-profiles-updated", { detail: updatedProfiles }),
  );
  window.dispatchEvent(new CustomEvent("harbor:nuvio-profile-changed"));

  if (await pushNuvioProfiles(payloads)) return nextIndex;
  const now = loadNuvioState();
  const kept = now.profiles.filter((p) => p.id !== newProfile.id);
  saveNuvioState({ ...now, profiles: kept });
  window.dispatchEvent(new CustomEvent("harbor:nuvio-profiles-updated", { detail: kept }));
  window.dispatchEvent(new CustomEvent("harbor:nuvio-profile-changed"));
  return null;
}

/**
 * Updates a specific Nuvio profile.
 */
export async function updateNuvioProfile(
  profileIndex: number,
  updates: Partial<ProfilePushPayload>,
): Promise<boolean> {
  let state = loadNuvioState();
  if (!state.profiles || state.profiles.length === 0) {
    await pullNuvioProfiles();
    state = loadNuvioState();
  }
  const existing = state.profiles;

  let resolvedAvatarUrl: string | null | undefined = undefined;
  let resolvedAvatarId: string | null | undefined = undefined;

  const rawAvatarUrl = updates.avatar_url !== undefined ? updates.avatar_url : updates.avatarUrl;
  if (rawAvatarUrl !== undefined) {
    if (rawAvatarUrl === null || rawAvatarUrl === "") {
      resolvedAvatarUrl = null;
      resolvedAvatarId = null;
      try {
        localStorage.removeItem(`harbor.nuvio.local-avatar.${profileIndex}`);
      } catch {}
      const optimisticProfiles = existing.map((p) =>
        p.profile_index === profileIndex ? { ...p, avatar_url: null, avatar_id: null } : p,
      );
      saveNuvioState({ ...state, profiles: optimisticProfiles });
      window.dispatchEvent(
        new CustomEvent("harbor:nuvio-profiles-updated", { detail: optimisticProfiles }),
      );
      window.dispatchEvent(new CustomEvent("harbor:nuvio-profile-changed"));
    } else if (typeof rawAvatarUrl === "string") {
      const trimmed = rawAvatarUrl.trim();
      if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
        resolvedAvatarUrl = trimmed;
        resolvedAvatarId = null;
        try {
          localStorage.setItem(`harbor.nuvio.local-avatar.${profileIndex}`, trimmed);
        } catch {}
        const optimisticProfiles = existing.map((p) =>
          p.profile_index === profileIndex ? { ...p, avatar_url: trimmed, avatar_id: null } : p,
        );
        saveNuvioState({ ...state, profiles: optimisticProfiles });
        window.dispatchEvent(
          new CustomEvent("harbor:nuvio-profiles-updated", { detail: optimisticProfiles }),
        );
        window.dispatchEvent(new CustomEvent("harbor:nuvio-profile-changed"));
      } else if (trimmed.startsWith("/kids/avatars/")) {
        resolvedAvatarUrl = trimmed;
        resolvedAvatarId = null;
        try {
          localStorage.setItem(`harbor.nuvio.local-avatar.${profileIndex}`, trimmed);
        } catch {}
        const optimisticProfiles = existing.map((p) =>
          p.profile_index === profileIndex ? { ...p, avatar_url: trimmed, avatar_id: null } : p,
        );
        saveNuvioState({ ...state, profiles: optimisticProfiles });
        window.dispatchEvent(
          new CustomEvent("harbor:nuvio-profiles-updated", { detail: optimisticProfiles }),
        );
        window.dispatchEvent(new CustomEvent("harbor:nuvio-profile-changed"));
        // Attempt upload in background to get permanent HTTPS URL for cloud
        void uploadNuvioCustomAvatar(trimmed, profileIndex).then((uploadedUrl) => {
          if (uploadedUrl) {
            try {
              localStorage.setItem(`harbor.nuvio.local-avatar.${profileIndex}`, uploadedUrl);
            } catch {}
            const currentProfiles = loadNuvioState().profiles.map((p) =>
              p.profile_index === profileIndex
                ? { ...p, avatar_url: uploadedUrl, avatar_id: null }
                : p,
            );
            saveNuvioState({ ...loadNuvioState(), profiles: currentProfiles });
            const payloads: ProfilePushPayload[] = currentProfiles.map((p) => ({
              profile_index: p.profile_index,
              name: p.name,
              avatar_color_hex: p.avatar_color_hex || "#1E88E5",
              uses_primary_addons: Boolean(p.uses_primary_addons),
              uses_primary_plugins: Boolean(p.uses_primary_plugins),
              avatar_id: null,
              avatar_url: p.avatar_url,
            }));
            void pushNuvioProfiles(payloads);
          }
        });
      } else if (trimmed.startsWith("data:") || trimmed.startsWith("/")) {
        // Optimistically apply local dataUrl or path to state so UI updates instantly (0ms)
        try {
          localStorage.setItem(`harbor.nuvio.local-avatar.${profileIndex}`, trimmed);
        } catch {}
        const optimisticProfiles = existing.map((p) =>
          p.profile_index === profileIndex ? { ...p, avatar_url: trimmed, avatar_id: null } : p,
        );
        saveNuvioState({ ...state, profiles: optimisticProfiles });
        window.dispatchEvent(
          new CustomEvent("harbor:nuvio-profiles-updated", { detail: optimisticProfiles }),
        );
        window.dispatchEvent(new CustomEvent("harbor:nuvio-profile-changed"));

        // If primary profile (slot 1), also push to Harbor ecosystem pfp
        if (profileIndex === 1) {
          void pushAvatarToEcosystem(trimmed);
        }

        // Upload to obtain public HTTPS URL for Nuvio Cloud
        const uploadedUrl = await uploadNuvioCustomAvatar(trimmed, profileIndex);
        if (uploadedUrl) {
          resolvedAvatarUrl = uploadedUrl;
          resolvedAvatarId = null;
          try {
            localStorage.setItem(`harbor.nuvio.local-avatar.${profileIndex}`, uploadedUrl);
          } catch {}
          const updatedWithRemoteUrl = loadNuvioState().profiles.map((p) =>
            p.profile_index === profileIndex
              ? { ...p, avatar_url: uploadedUrl, avatar_id: null }
              : p,
          );
          saveNuvioState({ ...loadNuvioState(), profiles: updatedWithRemoteUrl });
          window.dispatchEvent(
            new CustomEvent("harbor:nuvio-profiles-updated", { detail: updatedWithRemoteUrl }),
          );
          window.dispatchEvent(new CustomEvent("harbor:nuvio-profile-changed"));
          if (profileIndex === 1) {
            void pushAvatarToEcosystem(uploadedUrl);
          }
        } else {
          // Keep local dataUrl in Harbor so Harbor never loses the pfp!
          resolvedAvatarUrl = trimmed;
        }
      }
    }
  }

  const payloads: ProfilePushPayload[] = existing.map((p) => {
    if (p.profile_index === profileIndex) {
      const finalAvatarUrl =
        resolvedAvatarUrl !== undefined
          ? resolvedAvatarUrl
          : updates.avatar_url !== undefined
            ? updates.avatar_url
            : updates.avatarUrl !== undefined
              ? updates.avatarUrl
              : (p.avatar_url ?? null);

      const finalAvatarId =
        resolvedAvatarId !== undefined
          ? resolvedAvatarId
          : updates.avatar_id !== undefined
            ? updates.avatar_id
            : updates.avatarId !== undefined
              ? updates.avatarId
              : (p.avatar_id ?? null);

      return {
        profile_index: profileIndex,
        name: updates.name !== undefined ? updates.name.trim() : p.name,
        avatar_color_hex:
          updates.avatar_color_hex ?? updates.avatarColorHex ?? p.avatar_color_hex ?? "#1E88E5",
        uses_primary_addons:
          updates.uses_primary_addons !== undefined
            ? updates.uses_primary_addons
            : Boolean(p.uses_primary_addons),
        uses_primary_plugins: Boolean(p.uses_primary_plugins),
        avatar_id: finalAvatarUrl ? null : finalAvatarId,
        avatar_url: finalAvatarUrl,
        profile_background_id: p.profile_background_id ?? null,
        profile_background_url: p.profile_background_url ?? null,
      };
    }
    return {
      profile_index: p.profile_index,
      name: p.name,
      avatar_color_hex: p.avatar_color_hex || "#1E88E5",
      uses_primary_addons: Boolean(p.uses_primary_addons),
      uses_primary_plugins: Boolean(p.uses_primary_plugins),
      avatar_id: p.avatar_id ?? null,
      avatar_url: p.avatar_url ?? null,
      profile_background_id: p.profile_background_id ?? null,
      profile_background_url: p.profile_background_url ?? null,
    };
  });

  const chosenAvatarUrl =
    resolvedAvatarUrl !== undefined
      ? resolvedAvatarUrl
      : updates.avatar_url !== undefined
        ? updates.avatar_url
        : updates.avatarUrl !== undefined
          ? updates.avatarUrl
          : undefined;

  // OPTIMISTIC LOCAL UPDATE: Apply updates immediately to local state for 0ms lag
  const optimisticProfiles: NuvioProfile[] = existing.map((p) => {
    if (p.profile_index === profileIndex) {
      return {
        ...p,
        name: updates.name !== undefined ? updates.name.trim() : p.name,
        avatar_color_hex:
          updates.avatar_color_hex ?? updates.avatarColorHex ?? p.avatar_color_hex ?? "#1E88E5",
        uses_primary_addons:
          updates.uses_primary_addons !== undefined
            ? updates.uses_primary_addons
            : Boolean(p.uses_primary_addons),
        avatar_url: chosenAvatarUrl !== undefined ? chosenAvatarUrl : p.avatar_url,
      };
    }
    return p;
  });
  saveNuvioState({ ...state, profiles: optimisticProfiles });
  window.dispatchEvent(
    new CustomEvent("harbor:nuvio-profiles-updated", { detail: optimisticProfiles }),
  );
  window.dispatchEvent(new CustomEvent("harbor:nuvio-profile-changed"));

  const ok = await pushNuvioProfiles(payloads);
  if (ok) {
    window.dispatchEvent(new CustomEvent("harbor:nuvio-profiles-updated"));
  }
  return ok;
}

const nuvioSessionUnlockedIndices = new Set<number>();
const sessionPlaintextPins = new Map<number, string>();

/**
 * Transfers primary profile status to another Nuvio profile slot.
 * In Nuvio, Slot 1 is canonically the primary profile. Transferring primary
 * coordinates with the backend to swap identities, migrates cloud watch progress
 * and history, swaps server-side PIN credentials, and gives everything back upon failure.
 */
export function transferPrimaryNuvioProfile(
  targetSlotIndex: number,
  options?: {
    sourcePin?: string;
    targetPin?: string;
  },
): Promise<boolean> {
  return onlyHandover(() => handPrimaryOver(targetSlotIndex, options));
}

async function handPrimaryOver(
  targetSlotIndex: number,
  options?: Parameters<typeof transferPrimaryNuvioProfile>[1],
): Promise<boolean> {
  if (!isNuvioSignedIn() || targetSlotIndex <= 1 || targetSlotIndex > 6) {
    return false;
  }
  // A child profile cannot become the primary profile
  try {
    const rawKid = localStorage.getItem(nuvioKidKey(targetSlotIndex));
    if (rawKid && JSON.parse(rawKid)) return false;
  } catch {}

  const state = loadNuvioState();
  const slot1 = state.profiles.find((p) => p.profile_index === 1);
  const targetSlot = state.profiles.find((p) => p.profile_index === targetSlotIndex);
  if (!slot1 || !targetSlot) return false;

  // Resolve PIN credentials. A supplied PIN is verified here, so the transfer no
  // longer depends on the target profile having been unlocked earlier this session.
  const pinPlain1 = options?.sourcePin?.trim() || sessionPlaintextPins.get(1);
  const pinPlainTarget = options?.targetPin?.trim() || sessionPlaintextPins.get(targetSlotIndex);

  // If a profile has a PIN enabled, we MUST have its credentials to migrate it server-side.
  // Explicitly handle unavailable credentials before making any cloud or local modifications.
  if (slot1.pin_enabled) {
    if (!pinPlain1 || !pinPlain1.trim()) {
      console.warn(
        `[nuvio] Primary profile transfer aborted: Slot 1 has PIN enabled but plaintext credentials are not available.`,
      );
      return false;
    }
    if (!isNuvioProfileUnlocked(1)) {
      const verified = await verifyNuvioPin(1, pinPlain1, { skipProfilePull: true });
      if (!verified.unlocked) {
        console.warn("[nuvio] Primary profile transfer aborted: Slot 1 PIN was rejected.");
        return false;
      }
    }
  }
  if (targetSlot.pin_enabled) {
    if (!pinPlainTarget || !pinPlainTarget.trim()) {
      console.warn(
        `[nuvio] Primary profile transfer aborted: Slot ${targetSlotIndex} has PIN enabled but plaintext credentials are not available.`,
      );
      return false;
    }
    if (!isNuvioProfileUnlocked(targetSlotIndex)) {
      const verified = await verifyNuvioPin(targetSlotIndex, pinPlainTarget, {
        skipProfilePull: true,
      });
      if (!verified.unlocked) {
        console.warn(
          `[nuvio] Primary profile transfer aborted: Slot ${targetSlotIndex} PIN was rejected.`,
        );
        return false;
      }
    }
  }

  // One that shared the first profile's add-ons keeps that list, and the old primary now shares it.
  // With a list of its own the two trade.
  const sharesAddons = targetSlot.uses_primary_addons !== false;

  // Build the push payload for the backend
  const payloads: ProfilePushPayload[] = state.profiles.map((p) => {
    if (p.profile_index === 1) {
      return {
        profile_index: 1,
        name: targetSlot.name,
        avatar_id: targetSlot.avatar_id,
        avatar_url: targetSlot.avatar_url,
        avatar_color_hex: targetSlot.avatar_color_hex || "#1E88E5",
        uses_primary_addons: false,
        uses_primary_plugins: Boolean(targetSlot.uses_primary_plugins),
        profile_background_id: targetSlot.profile_background_id || null,
        profile_background_url: targetSlot.profile_background_url || null,
        pin_enabled: Boolean(targetSlot.pin_enabled),
      };
    }
    if (p.profile_index === targetSlotIndex) {
      return {
        profile_index: targetSlotIndex,
        name: slot1.name,
        avatar_id: slot1.avatar_id,
        avatar_url: slot1.avatar_url,
        avatar_color_hex: slot1.avatar_color_hex || "#1E88E5",
        uses_primary_addons: sharesAddons,
        uses_primary_plugins: Boolean(slot1.uses_primary_plugins),
        profile_background_id: slot1.profile_background_id || null,
        profile_background_url: slot1.profile_background_url || null,
        pin_enabled: Boolean(slot1.pin_enabled),
      };
    }
    return {
      profile_index: p.profile_index,
      name: p.name,
      avatar_id: p.avatar_id,
      avatar_url: p.avatar_url,
      avatar_color_hex: p.avatar_color_hex || "#1E88E5",
      uses_primary_addons: Boolean(p.uses_primary_addons),
      uses_primary_plugins: Boolean(p.uses_primary_plugins),
      profile_background_id: p.profile_background_id || null,
      profile_background_url: p.profile_background_url || null,
      pin_enabled: Boolean(p.pin_enabled),
    };
  });

  const accountId = getNuvioAccountId();
  if (!accountId) return false;

  // 1. HYDRATE BOTH SLOTS FROM THE CLOUD BEFORE TOUCHING ANYTHING.
  // A transfer must never migrate stale local caches: the target slot may
  // never have been opened on this device, and partial snapshots are rejected.
  try {
    const [watched1, watchedTarget, progress1, progressTarget] = await Promise.all([
      pullWatchedItemsFromNuvio(1, { force: true, allowInactiveSlot: true }),
      pullWatchedItemsFromNuvio(targetSlotIndex, { force: true, allowInactiveSlot: true }),
      pullWatchProgressSnapshotFromNuvio(1, accountId),
      pullWatchProgressSnapshotFromNuvio(targetSlotIndex, accountId),
    ]);
    if (
      watched1 === null ||
      watchedTarget === null ||
      progress1 === null ||
      progressTarget === null
    ) {
      console.warn(
        "[nuvio] Primary profile transfer aborted: could not read a complete cloud snapshot for both profiles",
      );
      return false;
    }
    const slots = [1, targetSlotIndex];
    for (const slot of slots) {
      const sent = await flushNuvioLibraryMutations(slot);
      const library = sent ? await readWholeNuvioLibrary(slot) : null;
      if (!library || getNuvioAccountId() !== accountId) {
        console.warn("[nuvio] Primary profile transfer aborted: could not read both libraries");
        return false;
      }
      writeCachedNuvioLibrary(slot, library, true, accountId);
    }
    if (!sharesAddons) {
      const lists = [await readNuvioAddonRows(1), await readNuvioAddonRows(targetSlotIndex)];
      const [first, second] = lists;
      // An empty answer is sometimes given for a list that has add-ons, and writing the other one
      // there would wipe them. Only two empty ones leave nothing to lose.
      const known = slots.some((slot) => readCachedNuvioAddons(slot, accountId).length > 0);
      const empty = (first?.length ?? 0) + (second?.length ?? 0) === 0 && !known;
      if (!first || !second || (!empty && (!first.length || !second.length))) {
        console.warn("[nuvio] Primary profile transfer aborted: could not read both add-on lists");
        return false;
      }
      if (getNuvioAccountId() !== accountId) return false;
      slots.forEach((slot, i) => writeCachedNuvioAddons(slot, lists[i]!, accountId));
    }
  } catch (err) {
    console.warn("[nuvio] Primary profile transfer aborted: cloud hydration failed", err);
    return false;
  }

  // 2. BACKUP SNAPSHOT FOR ROLLBACK IN CASE CLOUD DATA MIGRATION FAILS
  const slotKeyPrefixes = [
    "harbor.localcw.v1.nuvio-",
    "harbor.localcw.private.v1.nuvio-",
    "harbor.resume.private.v1.nuvio-",
    "harbor.manualwatched.v1.nuvio.",
    "harbor.manualwatched.v1.nuvio.v2.",
    "harbor.manualunwatched.v1.nuvio.",
    "harbor.manualunwatched.v1.nuvio.v2.",
    "harbor.watchlist.v1.nuvio.slot.",
    "harbor.watchlist.aggregate.v1.nuvio.slot.",
    "harbor.cw.dismissed.private.v1.nuvio-",
    "harbor.installed-addons.nuvio-",
    "harbor.nuvio.playback_items.slot.",
    "harbor.nuvio.watch_progress.slot.",
    "harbor.nuvio.watched_items.slot.",
    "harbor.nuvio.addons.v1.slot.",
    "harbor.nuvio.dismissedNextUp.v1.",
    "harbor.nuvio.local_progress.",
    "harbor.moviewatched.nuvio.",
    "harbor.watchedFlag.nuvio.",
    "harbor.nuvio.local-avatar.",
    "harbor.nuvio.locked-tabs.",
    NUVIO_STORE,
  ];

  const keyPairs: Array<[string, string]> = [];
  for (const prefix of slotKeyPrefixes) {
    keyPairs.push([`${prefix}1`, `${prefix}${targetSlotIndex}`]);
  }

  // Account-scoped keys strictly for the authenticated account
  keyPairs.push([
    getPlaybackItemsKey(1, accountId),
    getPlaybackItemsKey(targetSlotIndex, accountId),
  ]);
  keyPairs.push([
    getWatchProgressKey(1, accountId),
    getWatchProgressKey(targetSlotIndex, accountId),
  ]);
  keyPairs.push([getWatchedItemsKey(1, accountId), getWatchedItemsKey(targetSlotIndex, accountId)]);
  keyPairs.push([
    getDismissedNextUpStorageKey(1, accountId),
    getDismissedNextUpStorageKey(targetSlotIndex, accountId),
  ]);
  if (!sharesAddons) {
    keyPairs.push([
      getNuvioAddonsCacheKey(1, accountId),
      getNuvioAddonsCacheKey(targetSlotIndex, accountId),
    ]);
  }
  const libraryKeysTarget = nuvioLibraryKeys(targetSlotIndex, accountId);
  nuvioLibraryKeys(1, accountId).forEach((key, i) => keyPairs.push([key, libraryKeysTarget[i]]));
  keyPairs.push([getPinCacheKey(1, accountId), getPinCacheKey(targetSlotIndex, accountId)]);

  const storageBackup = new Map<string, string | null>();
  for (const [k1, kTarget] of keyPairs) {
    storageBackup.set(k1, localStorage.getItem(k1));
    storageBackup.set(kTarget, localStorage.getItem(kTarget));
  }

  // Pending sync mutations for authenticated account
  const pendingKey1 = getPendingSyncKey(1, accountId);
  const pendingKeyTarget = getPendingSyncKey(targetSlotIndex, accountId);
  storageBackup.set(pendingKey1, localStorage.getItem(pendingKey1));
  storageBackup.set(pendingKeyTarget, localStorage.getItem(pendingKeyTarget));

  for (const slot of [1, targetSlotIndex])
    storageBackup.set(nuvioKidKey(slot), localStorage.getItem(nuvioKidKey(slot)));

  const key1 = getPinCacheKey(1, accountId);
  const keyTarget = getPinCacheKey(targetSlotIndex, accountId);
  const pin1 = localStorage.getItem(key1);
  const pinTarget = localStorage.getItem(keyTarget);

  const handover = beginHandover({
    accountId,
    slot: targetSlotIndex,
    profiles: [slot1, targetSlot],
    lists: nuvioListsOf(1, targetSlotIndex, accountId, !sharesAddons),
  });
  const pins: HandoverPin[] = [];
  const pinsHere = new Map(sessionPlaintextPins);
  const unlockedHere = new Set(nuvioSessionUnlockedIndices);
  const own1 = slot1.pin_enabled ? pinPlain1! : null;
  const ownTarget = targetSlot.pin_enabled ? pinPlainTarget! : null;
  // Before each call: one that seems to fail can still have got there.
  const pinChanges = (slot: number) => {
    const first = slot === 1;
    pins.push({ slot, own: first ? own1 : ownTarget, other: first ? ownTarget : own1 });
    handover.pinsTouched = true;
    noteHandover(handover);
  };
  noteHandover(handover);

  try {
    // 3. NUVIO FIRST: the names, before anything here changes
    if (!(await pushNuvioProfiles(payloads)))
      throw new Error("Nuvio didn't take the changed profiles");
    handover.namesDone = handover.listsTouched = true;
    noteHandover(handover);

    // 4. MIGRATE CLOUD WATCH HISTORY, PROGRESS, AND DATA BETWEEN SLOTS
    const swapCloudOk = await swapNuvioProfileCloudData(1, targetSlotIndex, {
      addons: !sharesAddons,
    });
    if (!swapCloudOk) {
      throw new Error(
        `swapNuvioProfileCloudData failed to migrate cloud watch progress and history`,
      );
    }
    handover.listsDone = true;
    noteHandover(handover);

    // 5. MIGRATE SERVER-SIDE PIN CREDENTIALS
    // We verify each operation succeeded. Both setNuvioPin and clearNuvioPin return { unlocked: boolean, message?: string }.
    // If backend rejects or fails, abort immediately and rollback to prevent credential mismatch.
    if (slot1.pin_enabled && !targetSlot.pin_enabled) {
      pinChanges(targetSlotIndex);
      const setRes = await setNuvioPin(targetSlotIndex, pinPlain1!);
      if (!setRes.unlocked) {
        throw new Error(
          `Failed to set PIN on slot ${targetSlotIndex}: ${setRes.message || "rejected"}`,
        );
      }
      pinChanges(1);
      const clearRes = await clearNuvioPin(1, pinPlain1);
      if (!clearRes.unlocked) {
        throw new Error(`Failed to clear PIN on slot 1: ${clearRes.message || "rejected"}`);
      }
    } else if (!slot1.pin_enabled && targetSlot.pin_enabled) {
      pinChanges(1);
      const setRes = await setNuvioPin(1, pinPlainTarget!);
      if (!setRes.unlocked) {
        throw new Error(`Failed to set PIN on slot 1: ${setRes.message || "rejected"}`);
      }
      pinChanges(targetSlotIndex);
      const clearRes = await clearNuvioPin(targetSlotIndex, pinPlainTarget);
      if (!clearRes.unlocked) {
        throw new Error(
          `Failed to clear PIN on slot ${targetSlotIndex}: ${clearRes.message || "rejected"}`,
        );
      }
    } else if (slot1.pin_enabled && targetSlot.pin_enabled) {
      pinChanges(1);
      const set1Res = await setNuvioPin(1, pinPlainTarget!, pinPlain1);
      if (!set1Res.unlocked) {
        throw new Error(`Failed to set PIN on slot 1: ${set1Res.message || "rejected"}`);
      }
      pinChanges(targetSlotIndex);
      const setTargetRes = await setNuvioPin(targetSlotIndex, pinPlain1!, pinPlainTarget);
      if (!setTargetRes.unlocked) {
        throw new Error(
          `Failed to set PIN on slot ${targetSlotIndex}: ${setTargetRes.message || "rejected"}`,
        );
      }
    }

    // Nuvio has all of it.
    endHandover(handover);

    // 6. SWAP LOCAL STORAGE AND PIN CACHES
    if (pinTarget) localStorage.setItem(key1, pinTarget);
    else localStorage.removeItem(key1);
    if (pin1) localStorage.setItem(keyTarget, pin1);
    else localStorage.removeItem(keyTarget);

    // Swap session plaintext PINs
    if (pinPlainTarget) sessionPlaintextPins.set(1, pinPlainTarget);
    else sessionPlaintextPins.delete(1);
    if (pinPlain1) sessionPlaintextPins.set(targetSlotIndex, pinPlain1);
    else sessionPlaintextPins.delete(targetSlotIndex);

    // Swap session unlocked indices
    const un1 = nuvioSessionUnlockedIndices.has(1);
    const unTarget = nuvioSessionUnlockedIndices.has(targetSlotIndex);
    if (unTarget) nuvioSessionUnlockedIndices.add(1);
    else nuvioSessionUnlockedIndices.delete(1);
    if (un1) nuvioSessionUnlockedIndices.add(targetSlotIndex);
    else nuvioSessionUnlockedIndices.delete(targetSlotIndex);

    localStorage.removeItem(nuvioKidKey(1));
    // Nuvio's word for a child belongs to the place, and a grown-up comes to sit there.
    if (targetSlot.is_kids) localStorage.setItem(nuvioKidKey(targetSlotIndex), "false");
    else localStorage.removeItem(nuvioKidKey(targetSlotIndex));

    for (const [k1, kTarget] of keyPairs) {
      const v1 = storageBackup.get(k1);
      const vTarget = storageBackup.get(kTarget);
      if (vTarget !== null && vTarget !== undefined) localStorage.setItem(k1, vTarget);
      else localStorage.removeItem(k1);
      if (v1 !== null && v1 !== undefined) localStorage.setItem(kTarget, v1);
      else localStorage.removeItem(kTarget);
    }

    forgetNuvioLibraryCursor(1, accountId);
    forgetNuvioLibraryCursor(targetSlotIndex, accountId);

    // Swap and remap pending sync mutations so embedded profile_id matches destination slot
    const rawPending1 = storageBackup.get(pendingKey1);
    const rawPendingTarget = storageBackup.get(pendingKeyTarget);

    if (rawPendingTarget !== null && rawPendingTarget !== undefined) {
      const remapped = remapPendingChangesProfileId(rawPendingTarget, 1);
      localStorage.setItem(pendingKey1, remapped ?? rawPendingTarget);
    } else {
      localStorage.removeItem(pendingKey1);
    }

    if (rawPending1 !== null && rawPending1 !== undefined) {
      const remapped = remapPendingChangesProfileId(rawPending1, targetSlotIndex);
      localStorage.setItem(pendingKeyTarget, remapped ?? rawPending1);
    } else {
      localStorage.removeItem(pendingKeyTarget);
    }

    // 7. UPDATE LOCAL PROFILE STATE
    const newSlot1: NuvioProfile = {
      ...targetSlot,
      profile_index: 1,
      uses_primary_addons: false,
    };
    const newTarget: NuvioProfile = {
      ...slot1,
      profile_index: targetSlotIndex,
      uses_primary_addons: sharesAddons,
    };
    const updatedProfiles = state.profiles.map((p) => {
      if (p.profile_index === 1) return newSlot1;
      if (p.profile_index === targetSlotIndex) return newTarget;
      return p;
    });

    let nextActive = state.activeProfileIndex;
    if (state.activeProfileIndex === targetSlotIndex) {
      nextActive = 1;
    } else if (state.activeProfileIndex === 1) {
      nextActive = targetSlotIndex;
    }

    // Last, since nothing after it fails, and before the new places are told.
    swapNuvioLibraries(1, targetSlotIndex);
    void swapMet(ofNuvio("nuvio-1"), ofNuvio(`nuvio-${targetSlotIndex}`));
    // The sign-in can have been renewed meanwhile.
    saveNuvioState({
      ...loadNuvioState(),
      profiles: updatedProfiles,
      activeProfileIndex: nextActive,
    });

    await pullNuvioProfiles();

    // 8. DISPATCH SYNC EVENTS
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("harbor:nuvio-profiles-updated", { detail: updatedProfiles }),
      );
      window.dispatchEvent(new CustomEvent("harbor:nuvio-profile-changed"));
      window.dispatchEvent(new CustomEvent("harbor:active-profile-changed"));
      window.dispatchEvent(new CustomEvent("harbor:secondary-privileges-changed"));
      window.dispatchEvent(new CustomEvent("harbor:nuvio-playback-updated"));
      window.dispatchEvent(new CustomEvent("harbor:local-cw-changed"));
    }

    return true;
  } catch (err) {
    console.error("[nuvio] Primary profile transfer failed, rolling back:", err);

    const putBackHere = () => {
      for (const [k, v] of storageBackup) {
        if (v !== null) localStorage.setItem(k, v);
        else localStorage.removeItem(k);
      }
      if (pin1) localStorage.setItem(key1, pin1);
      else localStorage.removeItem(key1);
      if (pinTarget) localStorage.setItem(keyTarget, pinTarget);
      else localStorage.removeItem(keyTarget);
      saveNuvioState({
        ...loadNuvioState(),
        profiles: state.profiles,
        activeProfileIndex: state.activeProfileIndex,
      });
    };
    putBackHere();
    await undoHandover(handover, pins);
    if (getNuvioAccountId() !== accountId) return false;
    // What Nuvio told in between was partly the other one's.
    putBackHere();
    sessionPlaintextPins.clear();
    for (const [slot, pin] of pinsHere) sessionPlaintextPins.set(slot, pin);
    nuvioSessionUnlockedIndices.clear();
    for (const slot of unlockedHere) nuvioSessionUnlockedIndices.add(slot);
    for (const slot of [1, targetSlotIndex]) forgetNuvioLibraryCursor(slot, accountId);

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("harbor:nuvio-playback-updated"));
      window.dispatchEvent(new CustomEvent("harbor:local-cw-changed"));
    }

    return false;
  }
}

export function getPinCacheKey(profileIndex: number, accountId?: string | null): string {
  const accountIdVal = accountId || getNuvioAccountId() || "anon";
  return `harbor.nuvio.pin_cache.${accountIdVal}.${profileIndex}`;
}

export function getCachedNuvioPinHash(profileIndex: number): string | null {
  try {
    return localStorage.getItem(getPinCacheKey(profileIndex));
  } catch {
    return null;
  }
}

export function clearAllNuvioPinCaches(): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith("harbor.nuvio.pin_cache.")) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch (e) {
    console.warn("[nuvio-profiles] failed to clear pin caches", e);
  }
}

/** Its wrong PINs are counted with all others in Pier, so a restart forgets none. */
function pinAttemptKey(profileIndex: number): string {
  return `nuvio:${getNuvioAccountId() || "anon"}:${profileIndex}`;
}

function pinThrottleResult(profileIndex: number): PinVerifyResult | null {
  const retryAfter = Math.ceil(triesWait(pinAttemptKey(profileIndex)) / 1000);
  if (retryAfter <= 0) return null;
  return {
    unlocked: false,
    retry_after_seconds: retryAfter,
    message: `Too many attempts. Try again in ${retryAfter}s.`,
  };
}

/** Milliseconds until this profile's PIN may be tried again. */
export function nuvioPinWait(profileIndex: number): number {
  return (pinThrottleResult(profileIndex)?.retry_after_seconds ?? 0) * 1000;
}

const slotOf = (profile: { id: string }) => Number(profile.id.replace(/\D/g, ""));

function childIsOpen(): boolean {
  const { profiles, activeProfileIndex } = loadNuvioState();
  const open = profiles.find((one) => one.profile_index === (activeProfileIndex || 1));
  return !!open && isNuvioChild(open);
}

/** The PIN of any one of several people. Nuvio keeps them itself and checks one profile at a time. */
export function nuvioPinsCheck(able: { id: string }[]): GrownUpPin["verify"] {
  const checks = able.map((one) => nuvioPinCheck(slotOf(one)));
  const verify = async (pin: string) => {
    let answer: { ok: boolean; message?: string } = { ok: false };
    const wrong: (() => void)[] = [];
    for (const check of checks) {
      if (check.wait() > 0) continue;
      const undo = check.keepTries();
      answer = await check(pin);
      if (answer.ok) {
        // The right PIN of one is no wrong one for the others.
        for (const one of wrong) one();
        // It was typed for this one thing: a child doesn't get into that profile with it as well.
        if (childIsOpen()) for (const one of able) nuvioSessionUnlockedIndices.delete(slotOf(one));
        break;
      }
      wrong.push(undo);
    }
    return answer;
  };
  return Object.assign(verify, { wait: () => Math.min(...checks.map((one) => one.wait())) });
}

/** The check for this profile's PIN, with why it failed and how long to wait. */
export function nuvioPinCheck(profileIndex: number) {
  const check = async (pin: string) => {
    const res = await verifyNuvioPin(profileIndex, pin);
    return { ok: res.unlocked, message: res.message };
  };
  return Object.assign(check, {
    wait: () => nuvioPinWait(profileIndex),
    keepTries: () => keepTries(pinAttemptKey(profileIndex)),
  });
}

/**
 * Local PIN cache utilities (matches Nuvio Mobile ProfilePinCacheStorage).
 * Caches salted PBKDF2 digests for instantaneous 0ms profile unlocks.
 */
export async function rememberNuvioPin(profileIndex: number, pin: string): Promise<void> {
  try {
    const hash = await hashNuvioPin(pin);
    localStorage.setItem(getPinCacheKey(profileIndex), hash);
  } catch {}
}

export function forgetNuvioPin(profileIndex: number): void {
  try {
    localStorage.removeItem(getPinCacheKey(profileIndex));
  } catch {}
}

export async function verifyNuvioPinLocally(profileIndex: number, pin: string): Promise<boolean> {
  try {
    const cachedHash = localStorage.getItem(getPinCacheKey(profileIndex));
    if (!cachedHash) return false;
    const matches = await verifyNuvioPinHash(pin, cachedHash);
    if (matches && !cachedHash.startsWith(`${NUVIO_PIN_KDF}$`)) {
      // Upgrade the legacy fixed-salt digest in place, before anyone can decide to forget it.
      await rememberNuvioPin(profileIndex, pin);
    }
    return matches;
  } catch {
    return false;
  }
}

/**
 * Deletes a Nuvio profile slot via `sync_delete_profile_data` and propagates the update.
 * Operates optimistically: immediately expunges from local state and UI, and executes
 * cloud sync and push in the background for a snappy user experience.
 */
export async function deleteNuvioProfile(profileIndex: number): Promise<boolean> {
  if (profileIndex === 1) return false; // Primary profile cannot be deleted

  // 1. OPTIMISTIC LOCAL UPDATE: Disappear immediately from UI and state!
  const state = loadNuvioState();
  const remaining = state.profiles.filter((p) => p.profile_index !== profileIndex);
  const active =
    state.activeProfileIndex === profileIndex
      ? (remaining[0]?.profile_index ?? 1)
      : state.activeProfileIndex;

  saveNuvioState({ ...state, profiles: remaining, activeProfileIndex: active });
  window.dispatchEvent(new CustomEvent("harbor:nuvio-profiles-updated", { detail: remaining }));
  window.dispatchEvent(new CustomEvent("harbor:nuvio-profile-changed"));
  if (state.activeProfileIndex === profileIndex)
    tellActiveGone(state.profiles, profileIndex, remaining[0]);
  forgetSlot(profileIndex);

  if (!isNuvioSignedIn()) {
    return true;
  }

  // 2. BACKGROUND CLOUD SYNC: Propagate deletion to Supabase and other devices asynchronously
  const clientId = "harbor-desktop-sync-client-01";
  (async () => {
    try {
      let res = await nuvioFetch("/rest/v1/rpc/sync_delete_profile_data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_profile_id: profileIndex,
          p_origin_client_id: clientId,
        }),
      });

      if (!res.ok && (res.status === 404 || res.status === 400)) {
        res = await nuvioFetch("/rest/v1/rpc/sync_delete_profile_data", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            p_profile_id: profileIndex,
          }),
        });
      }

      // Push remaining roster to ensure the profile slot is expunged across all other devices
      const remainingPayloads: ProfilePushPayload[] = remaining.map((p) => ({
        profile_index: p.profile_index,
        name: p.name,
        avatar_color_hex: p.avatar_color_hex || "#1E88E5",
        uses_primary_addons: Boolean(p.uses_primary_addons),
        uses_primary_plugins: Boolean(p.uses_primary_plugins),
        avatar_id: p.avatar_id ?? null,
        avatar_url: p.avatar_url ?? null,
        profile_background_id: p.profile_background_id ?? null,
        profile_background_url: p.profile_background_url ?? null,
      }));
      await pushNuvioProfiles(remainingPayloads, { removed: [profileIndex] });
      await pullNuvioProfiles();
    } catch (err) {
      console.warn("[nuvio] background profile deletion sync failed", err);
    }
  })();

  return true;
}

const NUVIO_PIN_ANSWER_MS = 4_000;
/** Answers that say nothing about the PIN: Nuvio is down, too busy, or the sign-in has run out. */
const NO_PIN_ANSWER = new Set([401, 403, 404, 408, 429]);

/** What Nuvio says about a PIN. Null when no answer came in time. */
async function askNuvioAboutPin(
  profileIndex: number,
  pin: string,
): Promise<(PinVerifyResult & { wait: number }) | null> {
  const ask = async () => {
    const res = await nuvioFetch("/rest/v1/rpc/verify_profile_pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_profile_id: profileIndex,
        p_pin: pin,
      }),
    });

    if (!res.ok) {
      if (res.status >= 500 || NO_PIN_ANSWER.has(res.status)) return null;
      const errJson = (await res.json().catch(() => ({}))) as { message?: string };
      return { unlocked: false, message: errJson.message || "Invalid PIN", wait: 0 };
    }

    const raw = await res.json();
    const data = Array.isArray(raw) ? raw[0] : raw;
    return {
      unlocked: Boolean(data?.unlocked ?? (typeof raw === "boolean" ? raw : false)),
      retry_after_seconds: data?.retry_after_seconds ?? 0,
      message: data?.message,
      wait: Math.max(0, Number(data?.retry_after_seconds) || 0),
    };
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((done) => {
      timer = setTimeout(() => done(null), NUVIO_PIN_ANSWER_MS);
    });
    return await Promise.race([ask(), late]);
  } catch (err) {
    console.error("[nuvio] failed to verify PIN", err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verifies a Nuvio profile's PIN. Nuvio decides, because the PIN may have been changed on another
 * device. The one kept here only counts while Nuvio gives no answer.
 */
export async function verifyNuvioPin(
  profileIndex: number,
  pin: string,
  options?: { skipProfilePull?: boolean },
): Promise<PinVerifyResult> {
  const throttled = pinThrottleResult(profileIndex);
  if (throttled) return throttled;

  const signedIn = isNuvioSignedIn();
  const accountId = getNuvioAccountId();
  const tries = pinAttemptKey(profileIndex);
  const undo = keepTries(tries);
  noteTry(tries);
  const isMatchLocally = await verifyNuvioPinLocally(profileIndex, pin);
  const kept = getCachedNuvioPinHash(profileIndex);
  const answer = signedIn ? await askNuvioAboutPin(profileIndex, pin) : null;
  if (getNuvioAccountId() !== accountId) {
    undo();
    return { unlocked: false, message: "Network error verifying PIN" };
  }

  if (answer ? answer.unlocked : isMatchLocally) {
    forgetTries(tries);
    nuvioSessionUnlockedIndices.add(profileIndex);
    sessionPlaintextPins.set(profileIndex, pin);
    if (!isMatchLocally) {
      void rememberNuvioPin(profileIndex, pin);
      if (!options?.skipProfilePull) void pullNuvioProfiles();
    }
    return { unlocked: true };
  }

  // Refused, and not only for having tried too often: the PIN kept here is an old one.
  if (answer && isMatchLocally && !answer.wait && getCachedNuvioPinHash(profileIndex) === kept)
    forgetNuvioPin(profileIndex);
  holdTries(tries, answer?.wait ?? 0);
  const throttle = pinThrottleResult(profileIndex);
  if (throttle) return throttle;
  if (!answer)
    return {
      unlocked: false,
      message: signedIn ? "Network error verifying PIN" : "Not signed in to Nuvio",
    };
  const { wait: _, ...told } = answer;
  return told;
}

/**
 * Sets or updates a Nuvio profile's PIN via `set_profile_pin`.
 */
export async function setNuvioPin(
  profileIndex: number,
  pin: string,
  currentPin?: string,
): Promise<PinVerifyResult> {
  if (!isNuvioSignedIn()) {
    return { unlocked: false, message: "Not signed in to Nuvio" };
  }

  try {
    const body: Record<string, any> = {
      p_profile_id: profileIndex,
      p_pin: pin,
    };
    if (currentPin && currentPin.trim()) {
      body.p_current_pin = currentPin.trim();
    }

    const res = await nuvioFetch("/rest/v1/rpc/set_profile_pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as { message?: string };
      return { unlocked: false, message: errJson.message || "Failed to set PIN" };
    }

    const raw = await res.json().catch(() => null);
    const data = Array.isArray(raw) ? raw[0] : raw;
    if (data && typeof data === "object") {
      if (data.unlocked === false) {
        return { unlocked: false, message: data.message || "Failed to set PIN" };
      }
    } else if (raw === false) {
      return { unlocked: false, message: "Failed to set PIN" };
    }

    nuvioSessionUnlockedIndices.add(profileIndex);
    sessionPlaintextPins.set(profileIndex, pin);
    void rememberNuvioPin(profileIndex, pin);
    await pullNuvioProfiles();
    return { unlocked: true };
  } catch (err) {
    console.error("[nuvio] failed to set PIN", err);
    return { unlocked: false, message: "Network error setting PIN" };
  }
}

/**
 * Clears/removes a Nuvio profile's PIN via `clear_profile_pin`.
 */
export async function clearNuvioPin(
  profileIndex: number,
  currentPin?: string,
): Promise<PinVerifyResult> {
  if (!isNuvioSignedIn()) {
    return { unlocked: false, message: "Not signed in to Nuvio" };
  }

  try {
    const body: Record<string, any> = {
      p_profile_id: profileIndex,
    };
    if (currentPin && currentPin.trim()) {
      body.p_current_pin = currentPin.trim();
    }

    const res = await nuvioFetch("/rest/v1/rpc/clear_profile_pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as { message?: string };
      console.warn("[nuvio] clear_profile_pin RPC failure:", errJson);
      return { unlocked: false, message: errJson.message || "Failed to clear PIN on server" };
    }

    const raw = await res.json().catch(() => null);
    const data = Array.isArray(raw) ? raw[0] : raw;
    if (data && typeof data === "object") {
      if (data.unlocked === false) {
        return { unlocked: false, message: data.message || "Failed to clear PIN on server" };
      }
    } else if (raw === false) {
      return { unlocked: false, message: "Failed to clear PIN on server" };
    }

    forgetNuvioPin(profileIndex);
    sessionPlaintextPins.delete(profileIndex);
    nuvioSessionUnlockedIndices.delete(profileIndex);

    // Update local state directly so UI updates instantly without waiting
    const state = loadNuvioState();
    const updatedProfiles = state.profiles.map((p) =>
      p.profile_index === profileIndex ? { ...p, pin_enabled: false } : p,
    );
    saveNuvioState({ ...state, profiles: updatedProfiles });

    await pullNuvioProfiles();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("harbor:nuvio-profile-changed"));
      window.dispatchEvent(new CustomEvent("harbor:nuvio-profiles-updated"));
    }
    return { unlocked: true };
  } catch (err) {
    console.error("[nuvio] failed to clear PIN", err);
    return { unlocked: false, message: "Network error clearing PIN" };
  }
}

/**
 * Fetches the official Nuvio avatar catalog from `get_avatar_catalog`.
 */
export async function fetchNuvioAvatarCatalog(): Promise<AvatarCatalogItem[]> {
  try {
    const res = await nuvioFetch("/rest/v1/rpc/get_avatar_catalog", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    if (!res.ok) return catalogCache;
    const items = (await res.json()) as AvatarCatalogItem[];
    if (Array.isArray(items)) {
      const active = items.filter((i) => i.is_active);
      setAvatarCatalogCache(active);
      return active;
    }
    return catalogCache;
  } catch (err) {
    console.warn("[nuvio] failed to fetch avatar catalog", err);
    return catalogCache;
  }
}

export function isNuvioProfileLocked(profile: NuvioProfile | null | undefined): boolean {
  return Boolean(profile?.pin_enabled);
}

export function isNuvioProfileUnlocked(profileIndex: number): boolean {
  return nuvioSessionUnlockedIndices.has(profileIndex);
}

export function markNuvioProfileUnlocked(profileIndex: number): void {
  nuvioSessionUnlockedIndices.add(profileIndex);
}

export function clearNuvioSessionUnlocks(): void {
  nuvioSessionUnlockedIndices.clear();
  sessionPlaintextPins.clear();
}

export function refuseNuvioProfileSelect(
  target: NuvioProfile | null | undefined,
  unlockedIndices: ReadonlySet<number>,
  opts?: { unlocked?: boolean },
): boolean {
  if (!target) return true;
  if (opts?.unlocked === true) return false;
  if (!isNuvioProfileLocked(target)) return false;
  return !unlockedIndices.has(target.profile_index);
}

/** Whether the open profile is a child's and gives way to this one only with a grown-up's PIN. */
export function nuvioLeaveAsks(profileIndex: number, opts?: SwitchOptions): boolean {
  const state = loadNuvioState();
  const leaving = state.activeProfileIndex || 1;
  if (profileIndex === leaving || opts?.parent) return false;
  if (nuvioKidLock(leaving)) return true;
  const people = withGrownUp(state.profiles).map((p) => ({
    id: `nuvio-${p.profile_index}`,
    name: p.name,
    isPrimary: p.profile_index === 1,
    kid: isNuvioChild(p) ? { parentPinHash: nuvioKidLock(p.profile_index) } : null,
    passwordHash: p.pin_enabled ? "kept by Nuvio" : null,
  }));
  const person = (slot: number) => people.find((one) => one.id === `nuvio-${slot}`);
  return leaveAsks(people, person(leaving), person(profileIndex), opts);
}

/**
 * Sets the active Nuvio profile index (1..6).
 * Gated by PIN verification if profile has pin_enabled, and by the parent PIN when it leaves
 * a kid's profile.
 */
export function setActiveNuvioProfile(profileIndex: number, opts?: SwitchOptions): boolean {
  const state = loadNuvioState();
  const bounded = Math.max(1, Math.min(MAX_NUVIO_PROFILES, profileIndex));
  const target = withGrownUp(state.profiles).find((p) => p.profile_index === bounded);

  if (refuseNuvioProfileSelect(target, nuvioSessionUnlockedIndices, opts)) {
    console.warn(
      `[nuvio] Refusing switch to locked profile slot ${bounded} without PIN verification`,
    );
    return false;
  }

  if (nuvioLeaveAsks(bounded, opts)) {
    askParentToSwitch({ id: `nuvio-${bounded}`, unlocked: opts?.unlocked === true });
    return false;
  }

  // Clear previous session unlocks when switching profiles so other profiles don't stay unlocked
  nuvioSessionUnlockedIndices.clear();
  if (opts?.unlocked) {
    nuvioSessionUnlockedIndices.add(bounded);
  }

  if (state.activeProfileIndex === bounded) return true;

  saveNuvioState({ ...state, activeProfileIndex: bounded });
  window.dispatchEvent(
    new CustomEvent("harbor:nuvio-profile-changed", { detail: { profileIndex: bounded } }),
  );
  void fetchNuvioAddons(bounded).then(() => {
    window.dispatchEvent(new CustomEvent("harbor:nuvio-addons-changed"));
  });
  return true;
}

/**
 * Gets the current active Nuvio profile object.
 */
export function getActiveNuvioProfile(): NuvioProfile | null {
  const state = loadNuvioState();
  return (
    withGrownUp(state.profiles).find((p) => p.profile_index === state.activeProfileIndex) ||
    state.profiles[0] ||
    null
  );
}

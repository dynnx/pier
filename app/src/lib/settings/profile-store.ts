import { loadStoredSettings, parseStoredSettings, rememberOpenTitlesAs } from "./load";
import { setItemWithRecovery, setItemWithRecoveryDetailed } from "@/lib/storage-recovery";
import {
  flushSecrets,
  getSecret,
  getSecretsWriteStatus,
  secretsDurable,
  secretsSettled,
  setSecret,
  subscribeSecretsDurable,
} from "@/lib/secret-store";
import {
  TRAKT_LEGACY_MIGRATED_KEY,
  applySecretChanges,
  mergeSecrets,
  missingSecrets,
  parseSecrets,
  pickSecrets,
  serializeSecrets,
  settingsSecretsKey,
  settingsSecretsKeyForBlob,
  stripSecrets,
  type SettingsSecrets,
} from "./secret-fields";
import { FILE_WINS_KEY } from "./file-store";
import { mergeRecoveredSettings } from "./recovery";
import { withoutWorkedOut } from "@/lib/my-languages/setting";
import { mergeValues } from "@/lib/server/merge";
import type { Settings } from "./types";
import { NO_SUBLING_YET } from "@/lib/subling/shown";
import { forEverybody, forPerson, sublingChosen, waitsForSubling } from "./subling-wait";

export const MIRROR_KEY = "harbor.settings";
export const SHARED_KEY = "harbor.settings.shared";
export const PROFILES_KEY = "harbor.profiles.v1";
let lastSavedAt = 0;
/** Blobs whose last write failed, so what is stored there is older than what this window holds. */
const unwritten = new Set<string>();

export function profileKey(id: string): string {
  return `harbor.settings.${id}`;
}

export function sourceKeyFor(profileId: string, linked: boolean): string {
  return linked ? SHARED_KEY : profileKey(profileId);
}

function legacyTraktMigrated(): boolean {
  try {
    return localStorage.getItem(TRAKT_LEGACY_MIGRATED_KEY) != null;
  } catch {
    return false;
  }
}

export function serializeSettings(held: Settings): string {
  const settings = withoutWorkedOut(held);
  const { backgroundImage: _drop, ...themeRest } = settings.theme;
  void _drop;
  return JSON.stringify({ ...stripSecrets(settings, legacyTraktMigrated()), theme: themeRest });
}

// Until every secret is written to secrets.json, the blob keeps its secrets so no crash or failed write loses the only copy.
function serializeForBlob(held: Settings): string {
  if (secretsDurable()) return serializeSettings(held);
  const settings = withoutWorkedOut(held);
  const { backgroundImage: _drop, ...themeRest } = settings.theme;
  void _drop;
  return JSON.stringify({ ...settings, theme: themeRest });
}

function readSecretsAt(secretKey: string): SettingsSecrets {
  return parseSecrets(getSecret(secretKey));
}

const KNOWN_KEY = "harbor.key-names.v1";

/** Which keys each scope has, by name only, without those taken off here. */
function knownNames(): Record<string, string[]> {
  try {
    const known: unknown = JSON.parse(localStorage.getItem(KNOWN_KEY) ?? "{}");
    return known && typeof known === "object" && !Array.isArray(known)
      ? Object.fromEntries(Object.entries(known).filter(([, names]) => Array.isArray(names)))
      : {};
  } catch {
    return {};
  }
}

function rememberNames(secretKey: string, next: SettingsSecrets, before = next): void {
  const known = knownNames();
  const held = known[secretKey] ?? [];
  const names = [...new Set([...held, ...Object.keys(before), ...Object.keys(next)])].filter(
    (name) => name in next || !(name in before),
  );
  if (names.length === held.length && names.every((name) => held.includes(name))) return;
  try {
    localStorage.setItem(KNOWN_KEY, JSON.stringify({ ...known, [secretKey]: names }));
  } catch {
    // Full: only a key that is lost by itself can't be told from one taken off.
  }
}

/** True for a key of the open profile that is gone from the file it was in, and not by hand. */
export function keyLost(path: string): boolean {
  const { profileId, linked } = readActiveSource();
  const secretKey = settingsSecretsKey(profileId, linked);
  return !!knownNames()[secretKey]?.includes(path) && !(path in readSecretsAt(secretKey));
}

function writeSecretsAt(secretKey: string, next: SettingsSecrets): void {
  const secrets = parseSecrets(serializeSecrets(next));
  rememberNames(secretKey, secrets, readSecretsAt(secretKey));
  // Emptied by hand, it stays as an empty one: a missing one was lost, see tv-link/lost.ts.
  const emptied = getSecret(secretKey) === null ? null : "{}";
  setSecret(secretKey, serializeSecrets(secrets) ?? emptied);
}

export function readSettingsSecrets(profileId: string, linked: boolean): SettingsSecrets {
  return readSecretsAt(settingsSecretsKey(profileId, linked));
}

/** Applies explicit secret edits to a scope; an empty value deletes its entry. */
export function writeSettingsSecrets(
  profileId: string,
  linked: boolean,
  changes: SettingsSecrets,
): void {
  if (Object.keys(changes).length === 0) return;
  const key = settingsSecretsKey(profileId, linked);
  writeSecretsAt(key, applySecretChanges(readSecretsAt(key), changes));
}

/** Copies non-empty values the scope lacks into the store; never overwrites or deletes a stored one. */
function fillMissingSecrets(secretKey: string, source: object): void {
  const stored = readSecretsAt(secretKey);
  const missing = missingSecrets(source, stored);
  if (Object.keys(missing).length > 0) writeSecretsAt(secretKey, { ...stored, ...missing });
}

// Blob key to the secret scope its values belong to, for blobs kept whole until the next successful secrets_write.
const unstrippedBlobs = new Map<string, string>();
let durableSubscribed = false;

function stripOnceDurable(blobKey: string, secretKey: string): void {
  unstrippedBlobs.set(blobKey, secretKey);
  if (durableSubscribed) return;
  durableSubscribed = true;
  subscribeSecretsDurable(() => {
    const pending = Array.from(unstrippedBlobs);
    unstrippedBlobs.clear();
    for (const [blob, scope] of pending) moveBlobSecrets(blob, scope, false);
  });
}

/** Moves a stored blob's secrets into a scope (blob values win with `overwrite`) and strips the blob once they are durable. */
function moveBlobSecrets(blobKey: string, secretKey: string, overwrite: boolean): void {
  if (!secretsSettled() || !getSecretsWriteStatus().ok) return;
  try {
    const raw = localStorage.getItem(blobKey);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
    const embedded = pickSecrets(parsed);
    if (Object.keys(embedded).length === 0) return;
    if (overwrite) writeSecretsAt(secretKey, { ...readSecretsAt(secretKey), ...embedded });
    else fillMissingSecrets(secretKey, parsed);
    if (!secretsDurable()) {
      stripOnceDurable(blobKey, secretKey);
      return;
    }
    setItemWithRecovery(blobKey, JSON.stringify(stripSecrets(parsed, legacyTraktMigrated())));
  } catch {
    return;
  }
}

export function seedSharedFromLegacy(): void {
  try {
    if (localStorage.getItem(SHARED_KEY)) return;
    const legacy = localStorage.getItem(MIRROR_KEY);
    if (legacy) localStorage.setItem(SHARED_KEY, legacy);
  } catch {
    return;
  }
}

export function loadEffective(profileId: string, linked: boolean): Settings {
  const key = sourceKeyFor(profileId, linked);
  const blobKey = [key, SHARED_KEY, MIRROR_KEY].find((k) => localStorage.getItem(k) != null) ?? key;
  const secretKey = settingsSecretsKeyForBlob(blobKey);
  const settings = loadStoredSettings(blobKey);
  const theirs = forPerson(settings, profileId, blobKey !== profileKey(profileId));
  return secretKey ? mergeSecrets(theirs, readSecretsAt(secretKey)) : theirs;
}

/** Lightweight read for playback policy outside React. The mirror may
 * belong to another profile or be stale; follow the same precedence as
 * loadEffective() without parsing the complete settings object. */
export function readActiveSettingsRaw(): string | null {
  const { profileId, linked } = readActiveSource();
  return (
    localStorage.getItem(sourceKeyFor(profileId, linked)) ??
    localStorage.getItem(SHARED_KEY) ??
    localStorage.getItem(MIRROR_KEY)
  );
}

/** Old settings to bring back, or null when the open profile has saved ones: then nothing was lost. */
export function recoverableLegacyBlob(): string | null {
  const { profileId, linked } = readActiveSource();
  if (settingsHere(sourceKeyFor(profileId, linked))) return null;
  return localStorage.getItem(SHARED_KEY) ?? localStorage.getItem(MIRROR_KEY);
}

export function readActiveSource(): { profileId: string; linked: boolean } {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return { profileId: "default", linked: true };
    const s = JSON.parse(raw) as {
      profiles?: Array<{ id: string; settingsLinked?: boolean }>;
      activeId?: string | null;
    };
    const id = s.activeId || "default";
    const p = s.profiles?.find((x) => x.id === id);
    return { profileId: id, linked: p?.settingsLinked !== false };
  } catch {
    return { profileId: "default", linked: true };
  }
}

export function applyLegacyToActive(): boolean {
  const old = recoverableLegacyBlob();
  if (old == null) return false;
  const { profileId, linked } = readActiveSource();
  const target = sourceKeyFor(profileId, linked);
  // Saved now: with its old time the settings file on the disk would win again after the reload.
  lastSavedAt = Math.max(Date.now(), lastSavedAt + 1);
  const blob = JSON.stringify({
    ...JSON.parse(old),
    _savedAt: lastSavedAt,
    _savedSource: target,
  });
  if (!linked) copyScopeSecrets(settingsSecretsKey(profileId, true), profileId);
  const ok = setItemWithRecovery(target, blob);
  setItemWithRecovery(MIRROR_KEY, blob);
  const secretKey = settingsSecretsKey(profileId, linked);
  moveBlobSecrets(target, secretKey, false);
  moveBlobSecrets(MIRROR_KEY, secretKey, false);
  return ok;
}

/** Returns the settings.json copy, which drops secrets once secrets.json is writable. */
export function persistEffective(mine: Settings, profileId: string, linked: boolean): string {
  const source = sourceKeyFor(profileId, linked);
  const settings = forEverybody(mine, profileId, linked, settingsHere(source) ?? settingsHere(MIRROR_KEY));
  const secretKey = settingsSecretsKey(profileId, linked);
  if (secretsSettled()) {
    fillMissingSecrets(secretKey, settings);
    rememberNames(secretKey, readSecretsAt(secretKey));
  }
  lastSavedAt = Math.max(Date.now(), lastSavedAt + 1);
  const stamp = { _savedAt: lastSavedAt, _savedSource: source };
  const json = JSON.stringify({ ...JSON.parse(serializeForBlob(settings)), ...stamp });
  const ok = setItemWithRecoveryDetailed(source, json).ok;
  if (ok) rememberOpenTitlesAs(settings);
  if (ok) unwritten.delete(source);
  else unwritten.add(source);
  setItemWithRecoveryDetailed(MIRROR_KEY, json);
  if (secretsSettled() && !secretsDurable()) {
    stripOnceDurable(source, secretKey);
    stripOnceDurable(MIRROR_KEY, secretKey);
  }
  if (!ok) {
    console.error(
      `[settings] blob of ${json.length} chars did not persist in browser storage; disk backup required`,
    );
  }
  if (!secretsSettled() || !getSecretsWriteStatus().ok) return json;
  return JSON.stringify({ ...JSON.parse(serializeSettings(settings)), ...stamp });
}

/**
 * Saves only what changed here since `known`, on top of what is stored now, so another tab,
 * window or browser that saved in the meantime keeps its own changes.
 */
export function persistChanges(
  held: Settings,
  before: Settings | null,
  profileId: string,
  linked: boolean,
): string {
  const settings = withoutWorkedOut(held);
  const known = before && withoutWorkedOut(before);
  const source = sourceKeyFor(profileId, linked);
  if (!known || unwritten.has(source) || localStorage.getItem(source) == null)
    return persistEffective(settings, profileId, linked);
  const stored = withoutWorkedOut(loadEffective(profileId, linked));
  const merged = mergeRecoveredSettings(stored, settings, known);
  // A list or a group changed on both sides keeps both changes. This page goes on holding its own.
  for (const key of Object.keys(settings) as Array<keyof Settings>) {
    const mine = settings[key];
    if (key === "theme" || typeof mine !== "object" || mine === null) continue;
    (merged as Record<string, unknown>)[key] = mergeValues(known[key], mine, stored[key]);
  }
  return persistEffective(merged, profileId, linked);
}

/** A failed browser write must not hide a newer disk copy on the next launch. */
export function recoverSettingsFile(
  raw: string | null,
  profileId: string,
  linked: boolean,
): Settings | null {
  if (!raw) return null;
  try {
    const disk = JSON.parse(raw);
    if (!disk || typeof disk !== "object" || Array.isArray(disk)) return null;
    const source = sourceKeyFor(profileId, linked);
    if (disk._savedSource && disk._savedSource !== source) return null;
    const existing = localStorage.getItem(source) ?? localStorage.getItem(MIRROR_KEY);
    let restored = raw;
    if (existing) {
      const local = JSON.parse(existing);
      // Legacy files have no ordering information: keep the browser copy.
      const newer = typeof disk._savedAt === "number" && disk._savedAt > (local?._savedAt ?? 0);
      if (!newer && localStorage.getItem(FILE_WINS_KEY) === null) return null;
      // The disk copy carries no secrets, so the browser copy keeps any it still holds.
      if (local && typeof local === "object") {
        const kept = missingSecrets(local, pickSecrets(disk));
        if (Object.keys(kept).length > 0) restored = JSON.stringify(mergeSecrets(disk, kept));
      }
    }
    const { settings } = parseStoredSettings(restored);
    setItemWithRecoveryDetailed(source, restored);
    setItemWithRecoveryDetailed(MIRROR_KEY, restored);
    // Hydrate directly even if browser storage is still full.
    return mergeSecrets(
      forPerson(settings, profileId, linked),
      readSettingsSecrets(profileId, linked),
    );
  } catch {
    return null;
  }
}

/** Gives a profile its own copy of a scope's secrets, filling only what it lacks. */
function copyScopeSecrets(fromSecretKey: string, toProfileId: string): void {
  const from = readSecretsAt(fromSecretKey);
  if (Object.keys(from).length > 0)
    fillMissingSecrets(settingsSecretsKey(toProfileId, false), from);
}

/** Copies a settings blob into a profile's own blob, bringing the secrets of its scope along. */
export function copyBlobToProfile(fromBlobKey: string, blob: string, toProfileId: string): void {
  const target = profileKey(toProfileId);
  const fromSecretKey = settingsSecretsKeyForBlob(fromBlobKey);
  const toSecretKey = settingsSecretsKey(toProfileId, false);
  if (fromSecretKey && fromSecretKey !== toSecretKey) {
    writeSecretsAt(toSecretKey, readSecretsAt(fromSecretKey));
  }
  setItemWithRecovery(target, blob);
  moveBlobSecrets(target, toSecretKey, false);
  sublingChosen(toProfileId);
}

/** The settings held here under a blob key, or null when there are none or they can't be read. */
export function settingsHere(blobKey: string): Record<string, unknown> | null {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(blobKey) ?? "null");
    return held && typeof held === "object" && !Array.isArray(held)
      ? (held as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The keys that are still in the settings themselves, and not in the secret store. */
export function secretsOnlyInBlob(blobKey: string, held: object): SettingsSecrets {
  const secretKey = settingsSecretsKeyForBlob(blobKey);
  return missingSecrets(held, secretKey ? readSecretsAt(secretKey) : {});
}

/** Stores restored secrets in the scope of `scopeBlobKey`, then moves keys the restored blobs still embed there (blob values win). */
export function restoreSettingsSecrets(
  blobKeys: string[],
  scopeBlobKey: string,
  secrets: SettingsSecrets,
): void {
  const secretKey = settingsSecretsKeyForBlob(scopeBlobKey);
  if (!secretKey) return;
  if (Object.keys(secrets).length > 0) {
    writeSecretsAt(secretKey, { ...readSecretsAt(secretKey), ...secrets });
  }
  for (const key of blobKeys) moveBlobSecrets(key, secretKey, true);
}

/** Writes restored secrets to secrets.json, then returns the settings.json copy, without them once they are durable. */
export async function settingsFileAfterRestore(active: string): Promise<string> {
  await flushSecrets();
  if (!secretsDurable()) return active;
  return JSON.stringify(stripSecrets(JSON.parse(active) as object, legacyTraktMigrated()));
}

export function forkToProfile(profileId: string): void {
  const fromKey = localStorage.getItem(SHARED_KEY) != null ? SHARED_KEY : MIRROR_KEY;
  const shared = localStorage.getItem(fromKey);
  if (shared != null) copyBlobToProfile(fromKey, shared, profileId);
  else copyScopeSecrets(settingsSecretsKey(profileId, true), profileId);
}

/** Gives a profile its own settings: the ones it had before, or a copy of the shared ones the first time. */
export function openOwnSettings(profileId: string): "kept" | "copied" {
  if (settingsHere(profileKey(profileId))) return "kept";
  const waits = waitsForSubling(profileId);
  forkToProfile(profileId);
  const own = settingsHere(profileKey(profileId));
  if (waits && own)
    setItemWithRecovery(profileKey(profileId), JSON.stringify({ ...own, ...NO_SUBLING_YET }));
  return "copied";
}

export function dropProfileBlob(profileId: string): void {
  sublingChosen(profileId);
  try {
    localStorage.removeItem(profileKey(profileId));
  } catch {
    return;
  }
}

import {
  readActiveSource,
  restoreSettingsSecrets,
  secretsOnlyInBlob,
  settingsHere,
  settingsFileAfterRestore,
  sourceKeyFor,
  MIRROR_KEY,
  SHARED_KEY,
  PROFILES_KEY,
} from "./profile-store";
import { flushSecrets, getSecret } from "@/lib/secret-store";
import {
  isSettingsSecretsKey,
  mergeSecrets,
  missingSecrets,
  parseSecrets,
  pickSecrets,
  settingsSecretsKey,
  settingsSecretsKeyForBlob,
  SETTINGS_SECRETS_PREFIX,
  type SettingsSecrets,
} from "./secret-fields";
import type { Settings } from "./types";
import { writeSettingsFile } from "./file-store";
import { profilesHere } from "@/lib/active-profile-id";
import { restoredHomes } from "@/lib/kept-homes";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import { forgetYesOnDevice, torrentsOff, withoutYes } from "@/lib/torrent/direct-gate";

const LEGACY_KEY = "harbor.settings.v1";
const PROFILE_KEY = /^harbor\.settings\.(?:default|p_[a-z0-9]+_[a-z0-9]+)$/;

export function isSettingsBackupBlob(key: string): boolean {
  return key === MIRROR_KEY || key === SHARED_KEY || key === LEGACY_KEY || PROFILE_KEY.test(key);
}

type SettingsSource = ReturnType<typeof readActiveSource>;
type RestorePlan = {
  source: string;
  records: Record<string, string>;
  /** Restored blob key to the backup blob it came from, whose secret scope it takes over. */
  origins: Record<string, string>;
  active: string | null;
};

function decode(raw: string): Record<string, unknown> {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid settings in backup");
  }
  return value as Record<string, unknown>;
}

/** Profile-scoped settings must not be merged by blob size. The mirror identifies
 * the effective settings of the exporting profile; a full backup preserves its
 * roster and all canonical profile blobs instead. */
export function planSettingsRestore(
  data: Record<string, string>,
  destination: SettingsSource,
  now = Date.now(),
  /** Each profile's own settings in `data` are for the one with that id on this device. */
  everybodysOwn = false,
): RestorePlan | null {
  const blobs = Object.fromEntries(
    Object.entries(data)
      .filter(([key]) => isSettingsBackupBlob(key))
      .map(([key, raw]) => [key, decode(raw)]),
  );
  if (Object.keys(blobs).length === 0) return null;
  const full = data[PROFILES_KEY] != null || everybodysOwn;
  const source = sourceKeyFor(destination.profileId, destination.linked);
  const declaredSource = blobs[MIRROR_KEY]?._savedSource;
  const candidates = full
    ? [source, SHARED_KEY, MIRROR_KEY, LEGACY_KEY]
    : [
        typeof declaredSource === "string" && isSettingsBackupBlob(declaredSource)
          ? declaredSource
          : null,
        MIRROR_KEY,
        SHARED_KEY,
        LEGACY_KEY,
      ];
  const profiles = Object.keys(blobs).filter((key) => PROFILE_KEY.test(key));
  const activeKey =
    candidates.find((key): key is string => key != null && blobs[key] != null) ??
    (!full && profiles.length === 1 ? profiles[0] : undefined);
  if (!full && !activeKey) throw new Error("Backup has no identifiable active settings");

  const stamp = (blob: Record<string, unknown>, key: string) =>
    JSON.stringify({ ...blob, _savedAt: now, _savedSource: key });
  const records: Record<string, string> = {};
  const origins: Record<string, string> = {};
  if (full) {
    for (const [key, blob] of Object.entries(blobs)) {
      if (key !== SHARED_KEY && !PROFILE_KEY.test(key)) continue;
      records[key] = stamp(blob, key);
      origins[key] = key;
    }
  }
  const activeRaw = activeKey ? stamp(blobs[activeKey], source) : null;
  if (activeKey && activeRaw !== null) {
    records[source] = activeRaw;
    records[MIRROR_KEY] = activeRaw;
    origins[source] = activeKey;
  }
  return { source, records, origins, active: activeRaw };
}

const ADDRESSES = [
  "remoteStreamServerUrl",
  "togetherRelayUrl",
  "togetherCfAccountId",
  "communitySyncUrl",
  "posterBaseUrl",
] as const satisfies readonly (keyof Settings)[];

/** What a person made, each with an id of its own. */
const OWN_ITEMS = [
  "customStreamFilters",
  "customLists",
  "libraryGroups",
  "libraryGroupSections",
  "webhookRules",
  "musicSpeedPresets",
  "customGlslShaders",
  "customMpvScripts",
] as const satisfies readonly (keyof Settings)[];

const idOf = (item: unknown): unknown => (item as { id?: unknown } | null)?.id;

/** A restore puts settings back, and takes no key, address or own item of this device away. */
function keepOwn(
  raw: string,
  target: string,
  fileSecrets: SettingsSecrets,
  noTorrents: boolean,
): string {
  const own = settingsHere(target);
  // Whether torrents may play without a question is only ever answered on the device itself.
  const file = withoutYes(decode(raw), noTorrents ? null : own);
  if (!own) return JSON.stringify(file);
  // A file from a Pier that started with Discord on doesn't show anyone who had it off here.
  if (own.discordRichPresence === false) file.discordRichPresence = false;
  // Nobody had chosen Subling where the file was made: that turns nothing off here.
  if (file.sublingAway === "new" && "sublingInPlayer" in own) {
    file.sublingInPlayer = own.sublingInPlayer;
    file.sublingAway = own.sublingAway ?? "";
  }
  for (const name of ADDRESSES) {
    if (!file[name] && own[name]) file[name] = own[name];
  }
  for (const name of OWN_ITEMS) {
    const here = own[name];
    if (!Array.isArray(here) || here.length === 0) continue;
    const held = new Set(here.map(idOf));
    const saved = Array.isArray(file[name]) ? (file[name] as unknown[]) : [];
    file[name] = [...here, ...saved.filter((item) => !held.has(idOf(item)))];
  }
  Object.assign(file, restoredHomes(file, own, Date.now()));
  const inFile = { ...pickSecrets(file), ...fileSecrets };
  return JSON.stringify(
    mergeSecrets(file, missingSecrets(mergeSecrets({}, secretsOnlyInBlob(target, own)), inFile)),
  );
}

/**
 * From a file that has the keys but not the settings. Whoever is here gets their own. `only` is the
 * one person of the file, who isn't here: what they have only fills what is empty for who is open.
 */
function restoreKeysAlone(data: Record<string, string>, only: string | null): void {
  const { profileId, linked } = readActiveSource();
  const shared = settingsSecretsKey(profileId, true);
  const own = new Set([profileId, ...profilesHere().map((one) => one.id)]);
  const isHere = (key: string) =>
    key === shared || own.has(key.slice(SETTINGS_SECRETS_PREFIX.length + 1));
  const blobOf = (key: string) =>
    `harbor.settings.${key.slice(SETTINGS_SECRETS_PREFIX.length + 1)}`;
  for (const key of Object.keys(data).filter(isSettingsSecretsKey))
    if (isHere(key)) restoreSettingsSecrets([], blobOf(key), parseSecrets(data[key]));
  const mine = settingsSecretsKey(profileId, linked);
  if (data[mine]) return;
  const from = data[shared] || only === null ? shared : settingsSecretsKey(only, false);
  if (!data[from] || (from !== shared && isHere(from))) return;
  const here = {
    ...pickSecrets(settingsHere(blobOf(mine)) ?? {}),
    ...parseSecrets(getSecret(mine)),
  };
  const file = mergeSecrets({}, parseSecrets(data[from]));
  restoreSettingsSecrets([], blobOf(mine), missingSecrets(file, here));
}

/** Run as the last restore step, after other asynchronous restore work.
 * Complete the queued native write before the caller reloads the app. */
export async function restoreSettingsBackup(
  data: Record<string, string>,
  everybodysOwn = false,
  only: string | null = null,
): Promise<void> {
  const plan = planSettingsRestore(data, readActiveSource(), Date.now(), everybodysOwn);
  if (!plan) {
    restoreKeysAlone(data, only);
    await flushSecrets();
    return;
  }
  const secretsOf = (origin: string) => {
    const scope = settingsSecretsKeyForBlob(origin);
    return parseSecrets(scope ? data[scope] : null);
  };
  // Like the switch itself: torrents off in one profile takes the yes back for everybody here.
  const noTorrents = Object.values(plan.records).some((raw) => torrentsOff(decode(raw)));
  for (const [target, origin] of Object.entries(plan.origins)) {
    const secrets = secretsOf(origin);
    plan.records[target] = keepOwn(plan.records[target], target, secrets, noTorrents);
  }
  if (plan.active !== null) {
    plan.active = plan.records[plan.source];
    plan.records[MIRROR_KEY] = plan.active;
  }
  for (const [key, raw] of Object.entries(plan.records)) {
    if (!setItemWithRecovery(key, raw)) {
      throw new Error("Could not persist restored settings");
    }
  }
  if (noTorrents) forgetYesOnDevice();
  for (const [target, origin] of Object.entries(plan.origins)) {
    const blobs = target === plan.source ? [target, MIRROR_KEY] : [target];
    restoreSettingsSecrets(blobs, target, secretsOf(origin));
  }
  if (plan.active !== null) {
    await writeSettingsFile(await settingsFileAfterRestore(plan.active), { strict: true });
  }
}

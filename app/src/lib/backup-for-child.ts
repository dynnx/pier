import type { Backup, BackupSectionKey } from "./backup";
import { extrasWithoutSignIns, isStreamSignIn } from "./backup-extras";
import { signInsIn, withoutSignIns } from "./backup-sign-ins";
import { type Gaps, withoutKeys } from "./backup-without-keys";
import type { RestorePart } from "./restore-missing";
import { readActiveSource } from "./settings/profile-store";
import { settingsSecretsKey } from "./settings/secret-fields";

/** The address of an add-on that is the same for everybody. A key can be in any other one. */
const PLAIN_ADDON =
  /^(?:https?|stremio):\/\/[^\s/?#@]+\/(?:(?:[a-z-]{1,15}|v?\d{1,3})\/)*manifest\.json$/i;

function plainAddons(text: string): string | null {
  const isPlain = (item: unknown) => {
    const url = (item as { transportUrl?: unknown } | null)?.transportUrl ?? item;
    const texts = JSON.stringify(url)?.match(/[a-z][a-z0-9+.-]*:\/\/[^\s"\\]+/gi) ?? [];
    return texts.every((one) => PLAIN_ADDON.test(one));
  };
  try {
    const value: unknown = JSON.parse(text);
    if (!Array.isArray(value)) return isPlain(value) ? text : null;
    const kept = value.filter(isPlain);
    return kept.length === value.length ? text : kept.length > 0 ? JSON.stringify(kept) : null;
  } catch {
    return isPlain(text) ? text : null;
  }
}

/**
 * The backup as a child may have it: made into one without keys, whoever they are of. So the
 * sign-ins that are here stay as well. `leftOut` says what the child doesn't get.
 */
export function forChild(
  file: Backup,
  sectionOf: (key: string) => BackupSectionKey,
  needsLogin: (playlist: unknown) => boolean,
): { file: Backup; leftOut: Set<RestorePart> } {
  const leftOut = new Set<RestorePart>();
  const data = { ...file.data };
  const PLAYLISTS = "harbor.iptv.playlists.v1";
  for (const [key, text] of Object.entries(data)) {
    // "Sign-ins and keys", which a usual backup never has.
    if (sectionOf(key) === "sessions") {
      if (isStreamSignIn(key)) leftOut.add("signIns");
      delete data[key];
      continue;
    }
    let kept: string | null = text;
    if (sectionOf(key) === "addons") kept = plainAddons(text);
    if (key === PLAYLISTS)
      try {
        const all: unknown = JSON.parse(text);
        const free = Array.isArray(all) ? all.filter((one) => !needsLogin(one)) : [];
        kept = Array.isArray(all) && free.length === all.length ? text : JSON.stringify(free);
      } catch {
        kept = null;
      }
    if (kept === text) continue;
    leftOut.add("signIns");
    if (kept === null || kept === "[]") delete data[key];
    else data[key] = kept;
  }
  if (signInsIn(file.data).length > 0) leftOut.add("signIns");

  const gaps: Gaps = {};
  // Not "addons": rows and catalogs with the address of an add-on stay out too.
  const bare = withoutSignIns(data, new Set(), sectionOf, gaps);
  const nothing = ["", "null", "[]", "{}"];
  for (const [key, text] of Object.entries(data))
    if (
      !(key in bare) &&
      !nothing.includes(text) &&
      !["sessions", "other"].includes(sectionOf(key))
    )
      leftOut.add("lists");
  for (const [key, paths] of Object.entries(file.gaps ?? {}))
    gaps[key] = [...paths, ...(gaps[key] ?? [])];

  const extras = file.extras && extrasWithoutSignIns(file.extras);
  if (JSON.stringify(extras) !== JSON.stringify(file.extras)) leftOut.add("signIns");
  const isOwn = (image: string | null | undefined) => !image || image.startsWith("data:");
  const pictures = Object.entries(file.bgImages ?? {});
  const bgImages = Object.fromEntries(pictures.filter(([, image]) => isOwn(image)));
  if (Object.keys(bgImages).length < pictures.length || !isOwn(file.bgImage))
    leftOut.add("pictures");
  return {
    file: {
      ...file,
      data: bare,
      withoutKeys: true,
      gaps,
      extras,
      bgImages: file.bgImages && bgImages,
      bgImage: isOwn(file.bgImage) ? file.bgImage : undefined,
    },
    leftOut,
  };
}

/**
 * For a child who is open once the profiles of the file are here. Without settings of their own in
 * it they get everybody's, but not the keys that go with those.
 */
export function settingsForChild(data: Record<string, string>): Record<string, string> {
  const { profileId, linked } = readActiveSource();
  if (linked) return data;
  const [own, keys] = [`harbor.settings.${profileId}`, settingsSecretsKey(profileId, false)];
  const out = { ...data, [keys]: data[keys] ?? "{}" };
  const others = ["harbor.settings.shared", "harbor.settings", "harbor.settings.v1"];
  const from = others.find((key) => data[key] != null);
  if (data[own] != null || !from) return out;
  const bare = withoutKeys({ [from]: data[from] })[from];
  if (bare == null) return out;
  const { _leftOut, ...settings } = JSON.parse(bare);
  return { ...out, [own]: JSON.stringify(settings) };
}

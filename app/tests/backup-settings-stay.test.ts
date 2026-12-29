// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import { restoreSettingsBackup } from "../src/lib/settings/backup-restore.ts";
import { withoutKeys, withOwnSettings } from "../src/lib/backup-without-keys.ts";
import { keepAccounts } from "../src/lib/backup-people.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import {
  loadEffective,
  MIRROR_KEY,
  PROFILES_KEY,
  profileKey,
  SHARED_KEY,
} from "../src/lib/settings/profile-store.ts";

const me = "p_ijkl_mnop";
const kid = "p_qrst_uvwx";
const text = (key: string, over: object) =>
  JSON.stringify({ ...DEFAULT, ...over, _savedAt: 10, _savedSource: key });
const filter = (id: string, name = id) => ({ id, name });

function device(over: object, linked = true): void {
  localStorage.clear();
  const profiles = [{ id: me, settingsLinked: linked }, { id: kid }];
  localStorage.setItem(PROFILES_KEY, JSON.stringify({ activeId: me, profiles }));
  const key = linked ? SHARED_KEY : profileKey(me);
  localStorage.setItem(key, text(key, over));
  localStorage.setItem(MIRROR_KEY, text(key, over));
}
const now = (linked = true) => loadEffective(me, linked);

const ADDRESSES = [
  "remoteStreamServerUrl",
  "togetherRelayUrl",
  "togetherCfAccountId",
  "communitySyncUrl",
  "posterBaseUrl",
] as const;

test("an empty or missing address in a backup doesn't clear the one here", async () => {
  const here = Object.fromEntries(ADDRESSES.map((name) => [name, `http://${name}.invalid`]));
  for (const file of [text(MIRROR_KEY, {}), JSON.stringify({ hidePosterTitles: true })]) {
    device(here);
    await restoreSettingsBackup({ [MIRROR_KEY]: file });
    for (const name of ADDRESSES) assert.equal(now()[name], here[name], name);
  }
});

test("a filled-in address and the plain settings come from the backup", async () => {
  device({ remoteStreamServerUrl: "http://here.invalid", hidePosterTitles: false });
  const file = { remoteStreamServerUrl: "http://file.invalid", hidePosterTitles: true };
  await restoreSettingsBackup({ [MIRROR_KEY]: text(MIRROR_KEY, file) });
  assert.equal(now().remoteStreamServerUrl, "http://file.invalid");
  assert.equal(now().hidePosterTitles, true);
});

test("an empty key in a backup doesn't clear the one here", async () => {
  device({ tmdbKey: "made-up-key" });
  await restoreSettingsBackup({ [MIRROR_KEY]: text(MIRROR_KEY, { tmdbKey: "" }) });
  assert.equal(now().tmdbKey, "made-up-key");
});

test("own filters stay as they are, and those only the backup has are added", async () => {
  device({ customStreamFilters: [filter("one", "One, newer"), filter("two")] });
  const file = { customStreamFilters: [filter("three"), filter("one", "One, older")] };
  await restoreSettingsBackup({ [MIRROR_KEY]: text(MIRROR_KEY, file) });
  assert.deepEqual(
    now().customStreamFilters.map((one) => one.name),
    ["One, newer", "two", "three"],
  );
});

test("lists, groups, rules and files added here since the backup stay", async () => {
  const names = [
    "customLists",
    "libraryGroups",
    "libraryGroupSections",
    "webhookRules",
    "musicSpeedPresets",
    "customGlslShaders",
    "customMpvScripts",
  ] as const;
  device(Object.fromEntries(names.map((name) => [name, [{ id: "here", name: "Here" }]])));
  const file = Object.fromEntries(names.map((name) => [name, [{ id: "file", name: "File" }]]));
  await restoreSettingsBackup({ [MIRROR_KEY]: text(MIRROR_KEY, file) });
  const saved = JSON.parse(localStorage.getItem(SHARED_KEY)!);
  for (const name of names)
    assert.deepEqual(
      saved[name].map((one: { id: string }) => one.id),
      ["here", "file"],
      name,
    );
  assert.equal(localStorage.getItem(MIRROR_KEY), localStorage.getItem(SHARED_KEY));
});

test("each person keeps their own, and somebody without settings here gets those of the file", async () => {
  device({ customStreamFilters: [filter("mine")] }, false);
  const other = profileKey(kid);
  await restoreSettingsBackup(
    {
      [profileKey(me)]: text(profileKey(me), {}),
      [other]: text(other, { customStreamFilters: [filter("theirs")] }),
    },
    true,
  );
  assert.deepEqual(now(false).customStreamFilters, [filter("mine")]);
  assert.deepEqual(loadEffective(kid, false).customStreamFilters, [filter("theirs")]);
});

test("no backup brings back a yes to torrents, and none takes one away (BUG 752)", async () => {
  const yes = { torrentYes: true, p2pAutoConsent: true, streamMode: "p2p" } as const;
  const older = { [MIRROR_KEY]: text(MIRROR_KEY, yes) };
  const open = withoutKeys(older);
  for (const name of ["torrentYes", "p2pAutoConsent"])
    assert.equal(name in JSON.parse(open[MIRROR_KEY]), false);
  for (const linked of [true, false])
    for (const file of [older, withOwnSettings(open), open]) {
      device({}, linked);
      await restoreSettingsBackup(file);
      assert.equal(now(linked).torrentYes, false);
      assert.equal(now(linked).p2pAutoConsent, false);
      assert.equal(now(linked).streamMode, "both");
    }
  // Somebody the backup adds, without settings here.
  device({});
  await restoreSettingsBackup({
    ...older,
    [PROFILES_KEY]: localStorage.getItem(PROFILES_KEY)!,
    [profileKey(kid)]: text(profileKey(kid), yes),
  });
  assert.equal(loadEffective(kid, false).torrentYes, false);
  assert.equal(loadEffective(kid, false).p2pAutoConsent, false);
  assert.equal(loadEffective(kid, false).streamMode, "both");
  device(yes);
  await restoreSettingsBackup({ [MIRROR_KEY]: text(MIRROR_KEY, {}) });
  assert.equal(now().torrentYes, true);
  assert.equal(now().p2pAutoConsent, true);
  // A yes that lies next to torrents that are off is none, whatever the backup says about them.
  device({ ...yes, torrentsDisabled: true });
  await restoreSettingsBackup({ [MIRROR_KEY]: text(MIRROR_KEY, {}) });
  assert.equal(now().torrentsDisabled, false);
  assert.equal(now().torrentYes, false);
});

test("damaged settings here don't stop a restore", async () => {
  device({});
  localStorage.setItem(SHARED_KEY, "{broken");
  const file = { customStreamFilters: [filter("one")], posterBaseUrl: "http://file.invalid" };
  await restoreSettingsBackup({ [MIRROR_KEY]: text(MIRROR_KEY, file) });
  assert.deepEqual(now().customStreamFilters, [filter("one")]);
  assert.equal(now().posterBaseUrl, "http://file.invalid");
});

test("who shares the settings here goes on sharing them, and somebody new does as the file says", () => {
  const list = (...people: object[]) => JSON.stringify({ activeId: me, profiles: people });
  const switches = (file: string, own: string) =>
    (
      JSON.parse(keepAccounts(file, own, () => true)) as {
        profiles: { settingsLinked?: boolean }[];
      }
    ).profiles.map((one) => one.settingsLinked);
  const [linked, alone] = [true, false].map((settingsLinked) => ({ id: me, settingsLinked }));
  const added = { id: kid, settingsLinked: false };
  assert.deepEqual(switches(list(alone, added), list(linked)), [true, false]);
  assert.deepEqual(switches(list(linked, added), list(alone)), [false, false]);
  // Not there means shared.
  assert.deepEqual(switches(list(alone), list({ id: me })), [undefined]);
});

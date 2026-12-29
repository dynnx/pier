import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { DEFAULT as DEFAULT_SETTINGS } from "../src/lib/settings/defaults.ts";
import type { Settings } from "../src/lib/settings/types.ts";
import { wyzieKeyPatch } from "../src/views/big-picture/bp-service-keys.tsx";
import { bpSettingsControls, type BpCatId } from "../src/views/big-picture/bp-settings-catalog.ts";

const ids = (cat: BpCatId, patch: Partial<Settings> = {}) =>
  bpSettingsControls(cat, { ...DEFAULT_SETTINGS, ...patch }, (key) => key, 0, true, true).map(
    (control) => control.id,
  );

test("the TV has switches for recaps, credits and spoilers", () => {
  assert.ok(ids("playback").includes("skipRecap"));
  assert.ok(ids("playback").includes("skipOutro"));
  const parts = [
    "spoilerHideThumbnails",
    "spoilerHideTitles",
    "spoilerHideDescriptions",
    "spoilerSkipNext",
  ];
  assert.deepEqual(
    ids("home", { hideSpoilers: false }).filter((id) => id.includes("poiler")),
    ["hideSpoilers"],
  );
  assert.deepEqual(
    ids("home", { hideSpoilers: true }).filter((id) => id.includes("poiler")),
    ["hideSpoilers", ...parts],
  );
});

test("each switch has a place where its choice is kept", async () => {
  const commit = await readFile(
    new URL("../src/views/big-picture/bp-settings-commit.ts", import.meta.url),
    "utf8",
  );
  for (const id of [
    ...ids("playback", { torrentsDisabled: false }),
    ...ids("home", { hideSpoilers: true }),
  ])
    if (!["introdb", "home-rows", "home-tiles", "sources"].includes(id))
      assert.ok(commit.includes(`id === "${id}"`), id);
});

test("the key rows say that a key is kept, never the key", () => {
  const settings = { ...DEFAULT_SETTINGS, wyzieApiKey: "secret-one", theIntroDbKey: "secret-two" };
  const rows = (["subtitles", "playback"] as const).flatMap((cat) =>
    bpSettingsControls(cat, settings as Settings, (key) => key, 0, true, true),
  );
  assert.ok(
    rows.some((row) => row.id === "wyzie" && row.kind === "push" && row.detail === "Saved"),
  );
  assert.ok(
    rows.some((row) => row.id === "introdb" && row.kind === "push" && row.detail === "Saved"),
  );
  assert.ok(!JSON.stringify(rows).includes("secret-"));
});

test("a Wyzie key turns Wyzie on, taking it away turns it off", () => {
  const before = DEFAULT_SETTINGS.subProvidersEnabled;
  assert.deepEqual(wyzieKeyPatch(DEFAULT_SETTINGS, "k"), {
    wyzieApiKey: "k",
    subProvidersEnabled: { ...before, wyzie: true },
  });
  assert.equal(wyzieKeyPatch(DEFAULT_SETTINGS, "").subProvidersEnabled?.wyzie, false);
});

test("the TV picks a seasonal look and can stop skipping sponsors", () => {
  const look = (patch: Partial<Settings>) =>
    bpSettingsControls(
      "appearance",
      { ...DEFAULT_SETTINGS, ...patch },
      (key) => key,
      0,
      true,
      true,
    ).find((control) => control.id === "seasonalLook");
  for (const [patch, value] of [
    [{ festiveSnow: false, seasonPick: "summer" }, "off"],
    [{ festiveSnow: true, seasonPick: "summer" }, "summer"],
    [{ festiveSnow: true, seasonPick: "auto" }, "auto"],
  ] as const) {
    const row = look(patch);
    assert.ok(row?.kind === "options");
    assert.equal(row.value, value);
    assert.equal(row.options.length, 5);
  }
  assert.ok(ids("playback").includes("skipSponsors"));
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { settingsLine } from "../src/lib/cloud/settings-lines";
import { DEFAULT } from "../src/lib/settings/defaults";
import type { Settings } from "../src/lib/settings/types";
import { emptyBook, look, merge } from "../src/lib/tv-link/sync";

// BUG 420: "Hide anime" and "Hide adult content" are kept in the settings and in the open profile.
// Sync changed only the settings, and at the next start the profile put its old choice back.
type Hide = Settings["hideContent"];

function device() {
  let settings: Settings = structuredClone(DEFAULT);
  let profile: Hide | null = null;
  const lines = [
    settingsLine(
      () => settings,
      (patch) => void (settings = { ...settings, ...patch }),
      (hide) => void (profile &&= hide),
    ),
  ];
  const book = emptyBook();
  return {
    book,
    hidden: () => settings.hideContent.adult,
    /** What Settings does: both places. */
    choose(adult: boolean) {
      profile = { ...settings.hideContent, adult };
      settings = { ...settings, hideContent: profile };
    },
    /** What profile-identity-sync does at a start or when the profile is opened. */
    start() {
      if (profile) settings = { ...settings, hideContent: profile };
    },
    look: (at: number) => look(book, lines, at),
    take: (from: typeof book, at: number) => merge(book, lines, structuredClone(from.items), at),
  };
}

for (const first of [true, false])
  test(`"Hide adult content" stays ${first ? "on" : "off"} after a restart of the other device`, () => {
    const [a, b] = [device(), device()];
    let at = 1_790_000_000_000;
    const meet = () => {
      at += 60_000;
      a.look(at);
      b.look(at);
      b.take(a.book, at);
      a.take(b.book, at);
    };
    meet();
    b.choose(!first);
    meet();
    assert.equal(a.hidden(), !first);
    a.choose(first);
    meet();
    assert.equal(b.hidden(), first);
    b.start();
    meet();
    assert.deepEqual([a.hidden(), b.hidden()], [first, first]);
    a.start();
    meet();
    assert.deepEqual([a.hidden(), b.hidden()], [first, first]);
    // And the other way round, with both profiles holding a copy now.
    b.choose(!first);
    meet();
    a.start();
    meet();
    assert.deepEqual([a.hidden(), b.hidden()], [!first, !first]);
  });

test("the app hands these switches on to the open profile", () => {
  const hook = readFileSync(
    new URL("../src/views/big-picture/phone/use-link-sync.ts", import.meta.url),
    "utf8",
  );
  assert.match(hook, /settingsLine\(live\.settings, update, keepHidden\)/);
  assert.match(hook, /live\.updateProfile\(profile\.id, \{ hideContent \}\)/);
});

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

// Runs the Apple TV's own add-on list against a pretend Stremio: the real AddonStore, StremioAPI and
// StremioAccount, with only the settings, the disk and the network made up.
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const TV = "../../apple/tvOS/HarborTV";
const CLOUD = "../../apple/Shared/Remote/CloudSync.swift";
const hasSwift =
  process.platform === "darwin" &&
  spawnSync("xcrun", ["--find", "swiftc"]).status === 0;

/** The block that starts at the line `start`, up to its closing brace. */
function block(source: string, start: string): string {
  const from = source.indexOf(`\n${start}`);
  const to = source.indexOf("\n}", from);
  assert.ok(from >= 0 && to > from, `${start} is no longer there`);
  return source.slice(from, to + 2);
}

describe(
  'the Apple TV never takes "don\'t know" for an empty Stremio account',
  { skip: !hasSwift },
  () => {
    let folder = "";
    let said: Record<string, string> = {};

    before(() => {
      folder = mkdtempSync(join(tmpdir(), "addon-own-"));
      const cutOut = join(folder, "Extracted.swift");
      const run = join(folder, "run");
      const cloud = readFileSync(at(CLOUD), "utf8");
      const parts = ["extension LinkValue {", "enum CloudAddons {"];
      writeFileSync(
        cutOut,
        ["import Foundation", ...parts.map((p) => block(cloud, p))].join("\n"),
      );
      const services = [
        "AddonStore",
        "StremioAPI",
        "StremioAccount",
        "StremioAddonURL",
        "StremioLibraryItem",
      ].map((name) => at(`${TV}/Services/Stremio/${name}.swift`));
      execFileSync(
        "xcrun",
        [
          "swiftc",
          "-parse-as-library",
          "-swift-version",
          "5",
          "-o",
          run,
          ...services,
          at(`${TV}/Core/Models/Models.swift`),
          at("../../apple/Shared/Remote/LinkSync.swift"),
          at("../../apple/Shared/Remote/LinkHold.swift"),
          cutOut,
          at("fixtures/swift-sync/AddonStubs.swift"),
          at("fixtures/swift-sync/AddonOwnRun.swift"),
        ],
        { stdio: "pipe" },
      );
      const out = execFileSync(run, { encoding: "utf8", timeout: 60_000 });
      said = Object.fromEntries(
        out
          .trim()
          .split("\n")
          .map((l) => [
            l.slice(0, l.indexOf("=")),
            l.slice(l.indexOf("=") + 1),
          ]),
      );
    });
    after(() => rmSync(folder, { recursive: true, force: true }));

    test("one empty answer changes nothing", () => {
      assert.equal(said.one, "true,a,b");
    });

    test("a good answer in between is no reason to believe the next empty one", () => {
      assert.equal(said.goodBetween, "0,a,b");
    });

    test("another account and back changes nothing", () => {
      assert.equal(said.thereAndBack, "0,a,b,x");
    });

    test("an account without a name yet is left alone", () => {
      assert.equal(said.unnamed, "0,a,b");
    });

    test("a second bad answer never wipes the account", () => {
      assert.equal(said.twice, "a,b");
    });

    test("failed reads in between are no proof either", () => {
      assert.equal(said.failing, "a,b");
    });

    test("other devices are never told to take the add-ons off", () => {
      assert.equal(said.told, "3,0,0");
    });

    test("nor does that empty the account through another device", () => {
      assert.equal(said.spread, "0,a,b,c,d");
    });

    test("after an update, add-ons added on this TV count too", () => {
      assert.equal(said.addedHere, "a,b");
    });

    test("a bad first answer after signing in never wipes the account", () => {
      assert.equal(said.firstTime, "a,b");
    });

    test("an account known in another profile is known", () => {
      assert.equal(said.secondProfile, "a,b");
    });

    test("only a removal by a person is told to other devices", () => {
      assert.equal(said.rowMissing, ",0");
      assert.equal(said.signedOff, ",0");
      assert.equal(said.switchedOff, ",0");
      assert.equal(said.byHand, "b,0");
      assert.equal(said.replaced, "b,0");
      assert.equal(said.replacedHere, "a,b2,c");
    });

    test("what comes in by sync is never written to the account", () => {
      assert.equal(said.second, "a,b,b2,c,a,b,c,0");
      assert.equal(said.takenOff, "a,b2,c,a,b,c,0");
      assert.equal(said.reordered, "c,b2,a,a,b,c,0");
      assert.equal(said.wiped, ",a,b,0");
    });

    test("a change of one's own takes nothing of that along", () => {
      assert.equal(said.ownAfter, "c,b2,a,d,a,b,c,d");
      assert.equal(said.ownMove, "d,c,b2,a,a,b,d,c");
      assert.equal(said.restarted, "d,c,b2,a,a,b,d,c");
      assert.equal(said.wipedAdd, "p,a,b,p");
    });

    test("nothing goes back and forth, until the account itself changes", () => {
      assert.equal(said.steady, "true,true");
      assert.equal(said.addedAgain, "true");
    });

    test("removals of everything from an older Pier are never written to the account", () => {
      assert.equal(said.removedAll, "0,v3-cinemeta,a,b,c,d");
    });

    test("an add after that keeps all the others in the account", () => {
      assert.equal(said.thenAdds, "v3-cinemeta,a,b,c,d,p");
    });

    test("emptied here and filled elsewhere: a bad empty answer replaces nothing", () => {
      assert.equal(said.refilled, "v,w,x");
    });

    test("a synced removal stays off and is not told back and forth", () => {
      assert.equal(said.flip, "0,a,b,stays off,same time");
    });

    test("an add-on added again by a person is back on both", () => {
      assert.equal(said.backOnBoth, "true,true,a,b");
    });

    test("a removal that met an empty answer goes later", () => {
      assert.equal(said.later, "a,b,c;a,c");
    });

    test("BUG 18: put back on another device, a removal that still waited no longer reaches the account", () => {
      assert.equal(said.changedMind, "a,b,c,true");
    });

    test("BUG 18: the same for an address that was replaced here and put back there", () => {
      assert.equal(said.oldBack, "a,b,b2,c,true");
    });

    test("BUG 18: also when the removal is just being sent, or it is added again here", () => {
      assert.equal(said.onItsWay, "a,b,c,true");
      assert.equal(said.againHere, "a,b,c,true");
    });

    test("added here, taken off elsewhere before it was sent: it is not sent", () => {
      assert.equal(said.addedThenOff, "a,b,false");
    });
  },
);

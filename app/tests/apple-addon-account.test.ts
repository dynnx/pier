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

describe("the Stremio add-on list on the Apple TV", { skip: !hasSwift }, () => {
  let folder = "";
  let said: Record<string, string> = {};

  before(() => {
    folder = mkdtempSync(join(tmpdir(), "addon-account-"));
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
        at("fixtures/swift-sync/AddonRun.swift"),
      ],
      { stdio: "pipe" },
    );
    const out = execFileSync(run, { encoding: "utf8", timeout: 60_000 });
    said = Object.fromEntries(
      out
        .trim()
        .split("\n")
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
  });
  after(() => rmSync(folder, { recursive: true, force: true }));

  test("rows it can't read go back exactly as they came", () => {
    assert.equal(said.shown, "no");
    assert.equal(said.removed, "true");
    assert.equal(said.installed, "true,true");
    assert.equal(said.moved, "true,true,6");
  });

  test("an add-on installed for one account never reaches the next one", () => {
    assert.equal(said.install, "a;x");
  });

  test("an add-on copied to one account never reaches the next one", () => {
    assert.equal(said.copy, "a;x;false");
  });

  test("nothing is written after a sign-out, and the removal goes later", () => {
    assert.equal(said.signedOut, "0,false");
    assert.equal(said.signedInAgain, "a");
  });

  test("a change right after a profile switch leaves the other profile's list alone", () => {
    assert.equal(said.switched, "own");
  });

  test("two changes at the same moment both arrive", () => {
    assert.equal(said.both, "a,b,p,q");
  });

  test("an account that suddenly looks empty is left alone", () => {
    assert.equal(said.empty, "0,a,b,false");
    assert.equal(said.emptyHere, "true");
  });

  test("an empty first answer after a restart changes nothing either", () => {
    assert.equal(said.restart, "0,a,b,true");
    assert.equal(said.restartLater, "a,b,p,q");
  });

  test("rows that are no add-ons, or an error next to an empty list, change nothing", () => {
    assert.equal(said.junk, "0,a,b,true");
    assert.equal(said.error, "0,a,b,true");
    assert.equal(said.errorFirst, "0,a,b");
  });

  test("an add-on for an account that reads empty waits for a better answer", () => {
    assert.equal(said.new, "0,,true,false");
    assert.equal(said.newLater, "a,p");
  });

  test("an account emptied here isn't taken for empty either", () => {
    assert.equal(said.last, "a,false,false");
    assert.equal(said.lastBad, "a");
    assert.equal(said.lastLater, "p");
  });

  test("a list that wasn't saved is written later", () => {
    assert.equal(said.refused, "a,b,false");
    assert.equal(said.refusedLater, "b");
  });

  test("changes that wait are made to the account's own list, in one write", () => {
    assert.equal(said.swap, "d,a,b2,1,true");
  });

  test("an account that reads empty is filled by a yes only", () => {
    assert.equal(said.asked, "true,0");
    assert.equal(said.yes, "written,true,1,true,false,true");
  });

  test("a yes to a bad answer replaces nothing", () => {
    assert.equal(said.askBad, "true,notEmpty,a,b,0,true,false");
    assert.equal(said.askNever, "false,notEmpty,false,failed,1,a,0");
    assert.equal(said.askOther, "failed,,");
  });
});

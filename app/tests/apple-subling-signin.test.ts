import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

// Runs the iPhone's own `key|subling` line and the Apple TV's own way of taking it, cut out of the
// apps and compiled together: what one person's sign-in on the phone does to the other profiles.
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const TABLE = "../../apple/iOS/Harbor/Core/Remote/LinkSyncTable.swift";
const hasSwift =
  process.platform === "darwin" && spawnSync("xcrun", ["--find", "swiftc"]).status === 0;

/** From the first line that has `start` to the first later one that is `end`. */
function cut(path: string, start: string, end: string): string {
  const lines = readFileSync(at(path), "utf8").split("\n");
  const from = lines.findIndex((line) => line.includes(start));
  assert.ok(from >= 0, `${start} is no longer there`);
  const to = lines.findIndex((line, i) => i > from && line === end);
  assert.ok(to > from, `the end of ${start} is no longer there`);
  return lines.slice(from, to + 1).join("\n");
}

/** The phone's real line with what it is made of, and the real note of whose sign-in it is. */
function phoneLine(): string {
  // `stamp` is one line; what ends first after it is `sealed`.
  const parts = ["func stamp(", "func session(", "func sublingLine("];
  return [
    "import CryptoKit",
    "import Foundation",
    "@MainActor enum PhoneLine {",
    ...parts.map((part) => cut(TABLE, part, "    }").replaceAll("private static", "static")),
    "}",
    "@MainActor",
    cut("../../apple/Shared/Remote/CloudSync.swift", "struct SublingOwners {", "}"),
  ].join("\n");
}

/** Both apps have a `SublingSecrets` of their own; here the Apple TV's goes by another name. */
function television(): string {
  const path = "../../apple/tvOS/HarborTV/Services/Subling/SublingStorage.swift";
  return readFileSync(at(path), "utf8").replaceAll("SublingSecrets", "TelevisionSecrets");
}

describe("Subling's sign-in from an iPhone with two profiles", { skip: !hasSwift }, () => {
  let folder = "";
  let said: Record<string, string> = {};

  before(() => {
    folder = mkdtempSync(join(tmpdir(), "subling-signin-"));
    const cutOut = join(folder, "PhoneLine.swift");
    const run = join(folder, "run");
    writeFileSync(cutOut, phoneLine());
    const tv = join(folder, "Television.swift");
    writeFileSync(tv, television());
    const sources = [
      at("../../apple/Shared/Remote/LinkSync.swift"),
      at("../../apple/Shared/Remote/LinkHold.swift"),
      at("../../apple/Shared/Remote/WatchedTicks.swift"),
      at("../../apple/iOS/Harbor/Core/Profiles/ProfileSpace.swift"),
      at("../../apple/iOS/Harbor/Subling/SublingSignIn.swift"),
      tv,
      cutOut,
      at("fixtures/swift-sync/SignInRun.swift"),
    ];
    const flags = ["swiftc", "-parse-as-library", "-swift-version", "5", "-o", run];
    execFileSync("xcrun", [...flags, ...sources], { stdio: "pipe" });
    const out = execFileSync(run, { encoding: "utf8" });
    said = Object.fromEntries(
      out
        .trim()
        .split("\n")
        .map((l) => l.split(/=(.*)/).slice(0, 2)),
    );
  });
  after(() => rmSync(folder, { recursive: true, force: true }));

  test("reaches the Apple TV for the person who signed in", () => {
    assert.equal(said.sam, "sam,tv=in");
  });

  test("is not handed to the other profile", () => {
    assert.equal(said.kim, "nothing,tv=out");
  });

  test("is no longer sent for a profile that shared it before the update", () => {
    assert.equal(said["kim-before"], "nothing,tv=out");
  });
});

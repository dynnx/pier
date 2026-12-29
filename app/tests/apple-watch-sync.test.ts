import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

// Runs the Apple TV's own Continue Watching sync: the real LinkSync.swift, the real `watch|` line and
// the real library changes, cut out of their files and compiled with a small library around them.
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const REMOTE = "../../apple/tvOS/HarborTV/Services/Remote/LinkSyncTable.swift";
const CHANGES =
  "../../apple/tvOS/HarborTV/Services/Stremio/LibraryStore+Changes.swift";
const hasSwift =
  process.platform === "darwin" &&
  spawnSync("xcrun", ["--find", "swiftc"]).status === 0;

/** From the first line that matches `start` to the next one that matches `end`. */
function cut(
  source: string,
  start: RegExp,
  end: RegExp,
  keepEnd = true,
): string {
  const lines = source.split("\n");
  const from = lines.findIndex((line) => start.test(line));
  assert.ok(from >= 0, `${start} is no longer there`);
  const to = lines.findIndex((line, i) => i > from && end.test(line));
  assert.ok(to > from, `${end} is no longer there`);
  return lines.slice(from, keepEnd ? to + 1 : to).join("\n");
}

function extracted(): string {
  const table = readFileSync(at(REMOTE), "utf8");
  const changes = readFileSync(at(CHANGES), "utf8");
  const small = table
    .split("\n")
    .filter((l) =>
      /^ {4}(private )?static func (tail|parts|isTitle|type|poster|milliseconds)\(/.test(
        l,
      ),
    );
  const line = cut(table, /LinkLine\(key: "watch\|"/, /^ {8}\]/, false).replace(
    /\}\),\s*$/,
    "})",
  );
  const listed = cut(
    table,
    /LinkLine\(key: "watchlist\|"/,
    /LinkLine\(key: "watch\|"/,
    false,
  ).replace(/\}\),\s*$/, "})");
  const dismiss = changes
    .split(/(?=^ {4}(?:private )?func )/m)
    .filter((part) =>
      /^ {4}(?:private )?func dismissFromContinueWatching\(/.test(part),
    )
    .map((part) => cut(part, /func dismiss/, /^ {4}\}/));
  return [
    "import Foundation",
    "@MainActor enum TVLines {",
    ...small,
    cut(table, /static func item\(_ id/, /^ {4}\}/),
    "static var library: LibraryStore { .shared }",
    "static var isHandingBack = false",
    "static var places: Set<String> = []",
    "static var waitingForPlayer: Set<String> = []",
    `static var watch: LinkLine {\n${line}\n}`,
    `static var listed: LinkLine {\n${listed}\n}`,
    "static var titleLines: [LinkLine] { [listed, watch] }",
    cut(table, /static func handBackLibrary\(/, /^ {4}\}/),
    cut(table, /static func dateWatching\(/, /^ {4}\}/),
    "}",
    "@MainActor extension LibraryStore {",
    cut(changes, /func adoptProgress\(/, /^ {4}\}/),
    cut(changes, /func add\(_ item/, /^ {4}\}/),
    cut(changes, /func remove\(_ item/, /^ {4}\}/),
    ...dismiss,
    "}",
  ]
    .join("\n")
    .replaceAll("private static", "static");
}

describe("Continue Watching on the Apple TV", { skip: !hasSwift }, () => {
  let folder = "";
  let said: Record<string, string> = {};

  before(() => {
    folder = mkdtempSync(join(tmpdir(), "watch-sync-"));
    const cutOut = join(folder, "Extracted.swift");
    const run = join(folder, "run");
    writeFileSync(cutOut, extracted());
    const sources = [
      at("../../apple/Shared/Remote/LinkSync.swift"),
      at("../../apple/Shared/Remote/LinkHold.swift"),
      at("../../apple/Shared/Remote/WatchedTicks.swift"),
      cutOut,
      at("fixtures/swift-sync/WatchStubs.swift"),
      at("fixtures/swift-sync/WatchRun.swift"),
    ];
    const flags = [
      "swiftc",
      "-parse-as-library",
      "-swift-version",
      "5",
      "-o",
      run,
    ];
    execFileSync("xcrun", [...flags, ...sources], { stdio: "pipe" });
    const out = execFileSync(run, { encoding: "utf8" });
    said = Object.fromEntries(
      out
        .trim()
        .split("\n")
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
  });
  after(() => rmSync(folder, { recursive: true, force: true }));

  test("a title taken off another device's list leaves this one", () => {
    assert.match(said.removed, /^none,/);
  });

  test("the next episode started on another device takes the last one's place", () => {
    assert.equal(said.next, "tt1:1:2@300,pushed=tt1:1:2@300000");
  });

  test("an episode that is up next on another device keeps an unsaved show on the list", () => {
    // One millisecond is Stremio's own mark for it, as the iPhone writes it.
    assert.equal(said.upNext, "tt1:1:2@0,pushed=tt1:1:2@1");
    // It goes on as up next, not as a place.
    assert.equal(said.upNextSent, "true,0.0");
    assert.match(said.upNextOff, /^none,/);
  });

  test("a title newer ones pushed off the end of the list isn't taken off elsewhere", () => {
    // The first was only pushed off, the second was taken off by the viewer.
    assert.equal(said.hundred, "kept,gone,101");
  });

  test("a library tvOS cleared comes back and nothing is taken off elsewhere", () => {
    assert.equal(said.lost, "kept,kept,tt5:1:1@600,listed");
  });

  test("a lost library waits for the Stremio account, which goes first", () => {
    // Nothing is written before the account has answered; its later place wins over the one that was noted.
    assert.equal(said.waiting, "kept,kept,0,tt5:1:1@900,listed");
  });

  test("a title taken off elsewhere while the library was lost stays off", () => {
    // It stays off here and nothing goes back to the account. The first answer after a loss tells nobody (BUG 112).
    assert.equal(said.offElsewhere, "kept,kept,0,none,not listed");
  });

  test("a place the account never got comes back after the loss", () => {
    // The record in the account is older than what was noted here.
    assert.equal(said.neverSent, "kept,kept,tt5:1:1@600,listed");
  });

  test("a title put back elsewhere while the library was lost stays", () => {
    assert.equal(said.backElsewhere, "kept,listed");
  });

  test("a removal that came in before the account answered is still done", () => {
    assert.equal(said.offWaiting, "gone,not listed");
  });

  test("a title without a record says nothing about the watchlist or its place", () => {
    // Another library is open, as after signing out: no one took anything off.
    assert.equal(said.noRecord, "kept,kept");
  });

  test("a title really taken off the watchlist is still told", () => {
    assert.equal(said.off, "gone");
  });

  test("the next episode still takes its place when it only comes with a later sync", () => {
    assert.equal(said.later, "tt1:1:2@300,pushed=tt1:1:2@300000");
  });
});

import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub";
import en from "../src/lib/i18n/locales/en/game-save-backups";
import { SAVE_PROBLEMS, type SaveGithubState, type SaveState } from "../src/lib/games/save-engine";
import {
  findSaveGames,
  githubProblemKey,
  saveComparison,
  saveGithubLines,
  saveDevices,
  savePlaceLine,
  saveProblemKey,
  saveQuestions,
  saveStateLine,
  saveSummary,
  saveWhen,
} from "../src/lib/games/save-view";
import { fakeSaves, HERE, LAPTOP, saveBackup, saveStatus } from "./helpers/save-engine";

const text = en as Record<string, string>;
const STATES: SaveState[] = [
  "searching",
  "noSavesYet",
  "safe",
  "changed",
  "ask",
  "notFound",
  "registry",
  "newerElsewhere",
  "conflict",
  "off",
  "problem",
];

test("every state, problem and kind of backup has its own words", () => {
  const seen = new Set<string>();
  for (const code of SAVE_PROBLEMS) {
    const key = saveProblemKey(new Error(code));
    assert.ok(text[key], code);
    seen.add(text[key]);
    assert.equal(saveProblemKey(code), key);
  }
  assert.equal(seen.size, SAVE_PROBLEMS.length);
  assert.ok(text[saveProblemKey(new Error("os error 5: C:\\Users"))]);
  for (const state of STATES)
    assert.ok(text[saveStateLine(saveStatus({ gameId: "a", state })).key], state);
  for (const state of ["ready", "copying", "away", "notOurs", "full", "problem"] as const)
    for (const waiting of [0, 3])
      assert.ok(
        text[savePlaceLine({ id: "a", path: "a", state, waiting, waitingBytes: 0 }).key],
        state,
      );
  for (const kind of ["automatic", "manual", "beforeRestore", "kept"])
    assert.ok(text[`games.saves.kind.${kind}`]);
});

test("only what the person has to decide is a question, the hardest first", () => {
  const games = [
    ...STATES.map((state) => saveStatus({ gameId: state, state })),
    saveStatus({ gameId: "running", state: "problem", problem: "save_running" }),
    saveStatus({ gameId: "links", state: "problem", problem: "save_links" }),
  ];
  const ids = (child: boolean) => saveQuestions(games, child).map((game) => game.gameId);
  assert.deepEqual(ids(false), ["conflict", "newerElsewhere", "ask", "links", "problem"]);
  // A child can't pick folders, so it isn't asked for one.
  assert.deepEqual(ids(true), ["conflict", "newerElsewhere", "links", "problem"]);
});

test("the numbers count games with a backup, and what waits for the server", () => {
  const { overview } = fakeSaves();
  assert.deepEqual(saveSummary(overview), { covered: 0, total: 0, last: undefined, waiting: 0 });
  overview.games = [
    saveStatus({ gameId: "a", backups: 3, lastBackupAt: 5 }),
    saveStatus({ gameId: "b", backups: 1, lastBackupAt: 9 }),
    saveStatus({ gameId: "c", state: "registry" }),
  ];
  overview.places = [
    { id: "x", path: "x", state: "away", waiting: 4, waitingBytes: 0 },
    { id: "y", path: "y", state: "ready", waiting: 0, waitingBytes: 0 },
  ];
  assert.deepEqual(saveSummary(overview), { covered: 2, total: 3, last: 9, waiting: 4 });
});

test("days are calendar days, not 24 hours", () => {
  const now = new Date(2026, 11, 25, 0, 30).getTime();
  const at = (...parts: [number, number, number, number, number]) =>
    saveWhen(new Date(...parts).getTime(), "en", now);
  assert.match(at(2026, 11, 25, 0, 10), /^Today, 12:10/);
  assert.match(at(2026, 11, 24, 23, 50), /^Yesterday, 11:50/);
  assert.match(at(2026, 11, 23, 23, 50), /Dec 23, 11:50/);
  assert.match(at(2025, 11, 23, 9, 0), /2025/);
  assert.doesNotMatch(at(2026, 0, 3, 9, 0), /2026/);
  // A clock that runs ahead gives a date, not "tomorrow".
  assert.match(at(2026, 11, 26, 9, 0), /Dec 26/);
});

test("games are found in any case and way of writing, computers list this one first", () => {
  const games = ["Zed", "Pok\u00e9mon Red", "alpha"].map((name) =>
    saveStatus({ gameId: name, name }),
  );
  assert.deepEqual(
    findSaveGames(games, " POKE\u0301 ").map((game) => game.name),
    ["Pok\u00e9mon Red"],
  );
  assert.deepEqual(
    findSaveGames(games, "").map((game) => game.name),
    ["alpha", "Pok\u00e9mon Red", "Zed"],
  );
  const attic = { id: "attic", name: "Attic", os: "windows" };
  assert.deepEqual(
    saveDevices(
      [
        saveBackup({ id: "1", device: LAPTOP }),
        saveBackup({ id: "2", device: HERE }),
        saveBackup({ id: "3", device: attic }),
        saveBackup({ id: "4", device: LAPTOP }),
      ],
      HERE.id,
    ).map((device) => device.id),
    ["here", "attic", "laptop"],
  );
});

test("the plan reaches the file comparison whole", () => {
  const value = saveComparison(
    {
      token: "t",
      backup: saveBackup({ id: "1" }),
      cross: "same",
      folders: [],
      changes: [{ path: "a", kind: "add", backupBytes: 2 }],
      unchanged: 1,
      added: 2,
      replaced: 3,
      removed: 4,
    },
    "C:\\Saves",
  );
  assert.deepEqual(
    [value.target, value.unchanged, value.added, value.replaced, value.removed],
    ["C:\\Saves", 1, 2, 3, 4],
  );
  assert.deepEqual(value.changes, [
    { path: "a", status: "add", directory: false, currentBytes: null, snapshotBytes: 2 },
  ]);
});

test("GitHub: every state has words, and it never says all is there when something is not", () => {
  const lines = (state: SaveGithubState, part = {}) =>
    saveGithubLines({ state, waiting: 0, waitingBytes: 0, tooBig: 0, ...part }).map((line) => {
      assert.ok(text[line.key], `${state}: ${line.key}`);
      return line.key.replace("games.saves.", "");
    });
  for (const state of ["copying", "away", "waiting", "signIn", "notOurs", "problem"] as const)
    for (const waiting of [0, 3]) assert.equal(lines(state, { waiting }).length, 1, state);
  assert.deepEqual(lines("off"), ["github.off"]);
  assert.deepEqual(lines("off", { problem: "save_denied" }), ["problem.save_denied"]);
  // The same code means changed saves in a restore, and a code that ran out here.
  assert.deepEqual(lines("off", { problem: "save_expired" }), ["github.codeOver"]);
  assert.notEqual(text[githubProblemKey("save_away")], text[saveProblemKey("save_away")]);
  assert.deepEqual(lines("notOurs", { problem: "save_public" }), ["problem.save_public"]);
  assert.deepEqual(lines("ready"), ["place.ready"]);
  assert.deepEqual(lines("ready", { waiting: 2 }), ["place.copying"]);
  assert.deepEqual(lines("ready", { tooBig: 1 }), ["github.tooBig"]);
  assert.deepEqual(lines("away", { waiting: 2, tooBig: 1 }), ["place.away", "github.tooBig"]);
});

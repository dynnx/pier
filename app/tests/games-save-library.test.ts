import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import "./_localstorage-stub";
import { emptyLaunchConfig } from "../src/lib/games/custom-library";
import { quickLibrary } from "../src/lib/games/quick-library";
import type { EmulationStore } from "../src/lib/games/emulation";
import { emptyLibraryPreferences, romPreferenceId } from "../src/lib/games/library-preferences";
import {
  adoptOldFolders,
  keepUnseen,
  readHandedGames,
  readSaveExtras,
  saveGameId,
  saveLibrary,
  writeHandedGames,
} from "../src/lib/games/save-library";
import { saveFoldersKey, writeSaveFolders } from "../src/lib/games/saves";

beforeEach(() => localStorage.clear());
const custom = {
  id: "abc",
  name: "Lantern Bay",
  config: { ...emptyLaunchConfig(), executable: "D:\\Lantern\\game.exe" },
  linked: null,
  artwork: null,
  pinned: false,
  hidden: true,
  addedAt: 1,
  lastPlayed: 0,
  measuredSeconds: 0,
};
const steam = {
  appId: 480,
  name: "Tide Runner",
  installPath: "C:\\Steam\\Tide",
  libraryPath: "C:\\Steam",
  sizeBytes: 1,
  lastPlayed: 0,
  state: "installed" as const,
};
const rom = "W:/roms/a.gba";
const retro: EmulationStore = {
  version: 1,
  folders: [
    {
      id: "folder",
      root: "W:/roms",
      system: 24,
      scannedAt: 0,
      games: [
        {
          path: rom,
          name: "A cartridge",
          system: 24,
          available: true,
          format: "gba",
          discs: 1,
          sizeBytes: 100,
        },
      ],
      skipped: 0,
      limited: false,
    },
  ],
  profiles: {},
  lastPlayed: {},
  matches: {},
};
const wish = { id: "steam:9", steamId: 9, name: "Only a wish", capsule: "", platforms: [] };

test("a game goes over under the id its older backups have, also when it is hidden", () => {
  const quick = quickLibrary([steam], [custom], retro, [wish], emptyLibraryPreferences(), null, {
    includeHidden: true,
  });
  assert.equal(quick.length, 4);
  assert.deepEqual(
    saveLibrary(quick, [
      { id: "steam:480", name: "Twice" },
      { id: "gog:1", name: "Extra" },
    ]),
    [
      { id: "steam:480", name: "Tide Runner", steamId: 480, installPath: "C:\\Steam\\Tide" },
      { id: "local:abc", name: "Lantern Bay", executable: "D:\\Lantern\\game.exe" },
      { id: romPreferenceId(24, rom), name: "A cartridge", romPath: rom, romSystem: 24 },
      { id: "gog:1", name: "Extra" },
    ],
  );
  assert.equal(saveGameId({ id: "steam:480", source: "steam" }), "steam:480");
});

test("games Pier could not look at stay looked after, uninstalled ones do not", () => {
  const before = [
    { id: "steam:1", name: "One" },
    { id: "gog:2", name: "Two" },
    { id: "local:3", name: "Three" },
  ];
  assert.deepEqual(
    keepUnseen([{ id: "local:3", name: "Three again" }], before, (from) => from === "steam"),
    [
      { id: "local:3", name: "Three again" },
      { id: "steam:1", name: "One" },
    ],
  );
  writeHandedGames("p", before);
  assert.deepEqual(readHandedGames("p"), before);
  assert.deepEqual(readHandedGames("other"), []);
  assert.deepEqual(readSaveExtras("p"), []);
});

test("a folder from the older backups answers the question once", async () => {
  const folders = (source: string) => ({ version: 1 as const, source, vault: "" });
  writeSaveFolders("p", "a", folders("C:\\A"));
  writeSaveFolders("p", "b", folders("C:\\B"));
  writeSaveFolders("p", "c", folders("C:\\C"));
  localStorage.setItem(saveFoldersKey("p", "broken"), "{");
  const calls: string[][] = [];
  const run = () =>
    adoptOldFolders(
      "p",
      [
        { gameId: "broken", state: "ask" },
        { gameId: "a", state: "ask" },
        { gameId: "b", state: "safe" },
        { gameId: "c", state: "notFound" },
        { gameId: "none", state: "ask" },
      ],
      async (...call) => {
        calls.push(call);
        if (call[0] === "a") throw new Error("save_folder");
      },
    );
  await run();
  assert.deepEqual(calls, [
    ["a", "C:\\A"],
    ["c", "C:\\C"],
  ]);
  await run();
  assert.equal(calls.length, 2);
});

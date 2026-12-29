import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after, afterEach, beforeEach } from "node:test";
import { act } from "./helpers/picker-dom";
import { emptyLauncherSessions } from "../src/lib/games/launcher-sessions";
import type { SaveGame, SaveProfile } from "../src/lib/games/save-engine";

type Handed = { profile: SaveProfile; games: SaveGame[] };
let handed: Handed[], answers: Record<string, () => unknown>, refusals: number;
Object.assign(globalThis, { isTauri: true, MutationObserver: window.MutationObserver });
Object.assign(window, {
  isTauri: true,
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { windowLabel: "main", label: "main" },
    },
    convertFileSrc: (path: string) => path,
    invoke: async (command: string, args: any) => {
      if (command === "games_saves_set_library") {
        if (refusals-- > 0) throw "save_busy";
        handed.push(args);
      }
      if (command === "games_saves_overview") return { games: [] };
      if (answers[command]) return answers[command]();
      if (command.startsWith("plugin:event")) return 1;
      if (command === "games_launcher_sessions") return emptyLauncherSessions();
      return command.startsWith("games_") ? [] : null;
    },
    transformCallback: () => 1,
    unregisterCallback() {},
  },
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  __TAURI_OS_PLUGIN_INTERNALS__: { platform: "windows", os_type: "windows" },
});
Object.defineProperty(window.navigator, "userAgent", {
  value: "Windows NT 10.0",
  configurable: true,
});

const { createRoot } = await import("react-dom/client");
const { SettingsProvider } = await import("../src/lib/settings");
const { ProfilesProvider, useProfiles } = await import("../src/lib/profiles");
const { GameAccessProvider } = await import("../src/views/games/game-access-context");
const { GameSaveKeeper } = await import("../src/views/games/game-save-keeper");
const { emptyLaunchConfig, customLibraryKey } = await import("../src/lib/games/custom-library");
const { useGameAccess } = await import("../src/views/games/game-access");

const steam = (libraries = [{ path: "C:\\Steam", available: true, appCount: 1 }]) => ({
  steamFound: true,
  libraries,
  warnings: [] as string[],
  games: [
    {
      appId: 480,
      name: "Tide Runner",
      installPath: "C:\\Steam\\Tide",
      libraryPath: "C:\\Steam",
      sizeBytes: 1,
      lastPlayed: 0,
      state: "installed",
    },
  ],
});
const epic = () => ({
  supported: true,
  clients: [],
  warnings: [] as string[],
  games: [
    {
      id: "gog:77",
      launcher: "gog",
      productId: "77",
      name: "Lantern Bay",
      installPath: "D:\\Lantern",
      state: "installed",
      launchMode: "play",
    },
  ],
});
const shortcuts = () => ({
  steamFound: true,
  activeAccountId: 1,
  accounts: [1],
  warnings: [] as string[],
  games: [],
});
const own = (profile: string, id: string, name: string) =>
  localStorage.setItem(
    customLibraryKey(profile),
    JSON.stringify({
      version: 1,
      sessions: [],
      games: [
        {
          id,
          name,
          config: { ...emptyLaunchConfig(), executable: `D:\\${id}.exe` },
          linked: null,
          artwork: null,
          pinned: false,
          hidden: false,
          addedAt: 1,
          lastPlayed: 0,
          measuredSeconds: 0,
        },
      ],
    }),
  );

let root: ReturnType<typeof createRoot>, people: ReturnType<typeof useProfiles>;
let access: ReturnType<typeof useGameAccess>;
const App = () => {
  people = useProfiles();
  return (
    <GameAccessProvider profile={people.activeProfile?.id ?? "default"} gamesActive={false}>
      <GameSaveKeeper enabled />
      <Look />
    </GameAccessProvider>
  );
};
const Look = () => ((access = useGameAccess()), null);
const start = () =>
  act(async () =>
    root.render(
      <SettingsProvider>
        <ProfilesProvider>
          <App />
        </ProfilesProvider>
      </SettingsProvider>,
    ),
  );
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 80 && !ready(); i++)
    await act(async () => void (await new Promise((done) => setTimeout(done, 100))));
  assert.ok(ready(), JSON.stringify(handed));
};
const wait = (ms: number) =>
  act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const ids = () =>
  handed
    .at(-1)
    ?.games.map((game) => game.id)
    .sort() ?? [];
beforeEach(() => {
  localStorage.clear();
  handed = [];
  refusals = 0;
  answers = {
    games_scan_steam: steam,
    games_scan_launchers: epic,
    games_scan_steam_shortcuts: shortcuts,
  };
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => act(() => root.unmount()));
// The providers keep their clocks running.
after(() => setTimeout(() => process.exit(), 100));

test("a start without opening Games hands over the games of every store", async () => {
  await start();
  await until(() => ids().length === 2);
  assert.deepEqual(ids(), ["gog:77", "steam:480"]);
  const count = handed.length;
  await wait(2000);
  // The same list isn't sent twice.
  assert.equal(handed.length, count);
});

test("a new game goes over, and an engine that is still opening is asked again", async () => {
  refusals = 2;
  await start();
  await until(() => ids().length === 2);
  answers.games_scan_steam = () => {
    const scan = steam();
    return { ...scan, games: [...scan.games, { ...scan.games[0], appId: 9, name: "Fernwalk" }] };
  };
  await act(async () => void (await access.library.refresh()));
  await until(() => ids().includes("steam:9"));
});

test("another profile hands over its own games, under its own name", async () => {
  await start();
  await until(() => handed.length > 0);
  const first = people.activeProfile!.id;
  await act(async () => void people.createProfile({ name: "Alex", color: "#7dd3fc" } as never));
  const alex = people.profiles.find((one) => one.name === "Alex")!;
  own(alex.id, "11111111-2222-4333-8444-555555555555", "Night Freight");
  await act(async () => void people.selectProfile(first));
  await act(async () => void people.selectProfile(alex.id));
  await until(() => handed.at(-1)!.profile.id === alex.id && ids().length === 3);
  assert.equal(handed.at(-1)!.profile.name, "Alex");
  assert.ok(ids().includes("local:11111111-2222-4333-8444-555555555555"));
});

test("a store that can't be read doesn't make the list shorter", async () => {
  await start();
  await until(() => ids().length === 2);
  for (const broken of [
    { games_scan_launchers: () => ({ ...epic(), games: [], warnings: ["gog"] }) },
    { games_scan_launchers: () => Promise.reject("no") },
    { games_scan_steam: () => ({ ...steam([]), games: [], steamFound: false }) },
    { games_scan_steam: () => Promise.reject("no") },
  ]) {
    await act(() => root.unmount());
    root = createRoot(document.getElementById("root")!);
    handed = [];
    Object.assign(answers, { games_scan_steam: steam, games_scan_launchers: epic }, broken);
    await start();
    await wait(2500);
    assert.ok(handed.length > 0);
    for (const one of handed) assert.equal(one.games.length, 2);
  }
  // A game that was really removed goes.
  answers.games_scan_steam = steam;
  answers.games_scan_launchers = () => ({ ...epic(), games: [] });
  await act(async () => void (await access.launchers.refresh()));
  await act(async () => void (await access.library.refresh()));
  await until(() => ids().length === 1);
});

test("an empty list is only believed once every store has answered", async () => {
  let answer!: (scan: unknown) => void;
  answers.games_scan_launchers = () => ({ ...epic(), games: [] });
  answers.games_scan_steam = () => new Promise((done) => (answer = done));
  await start();
  await wait(2500);
  assert.equal(handed.length, 0);
  await act(async () => answer({ ...steam(), games: [] }));
  await until(() => handed.length === 1);
  assert.deepEqual(handed[0].games, []);
});

test("a child's profile hands over nothing, so the grown-up's games stay looked after", async () => {
  await start();
  await until(() => ids().length === 2);
  handed = [];
  await act(
    async () =>
      void people.createProfile({
        name: "Sam",
        color: "#7dd3fc",
        kid: { age: 7, curfewMinutes: null, parentPinHash: null },
      } as never),
  );
  const sam = people.profiles.find((one) => one.name === "Sam")!;
  await act(async () => void people.selectProfile(sam.id));
  handed = handed.filter((one) => one.profile.id === sam.id);
  await wait(2500);
  assert.equal(people.activeProfile!.id, sam.id);
  assert.deepEqual(handed, []);
});

test("the app itself carries it, on every page and in Big Picture", () => {
  const app = readFileSync("src/App.tsx", "utf8");
  assert.match(
    app,
    /<GameSaveKeeper enabled=\{installFeatures\.games\} gamesOpen=\{gamesTop\} \/>/,
  );
});

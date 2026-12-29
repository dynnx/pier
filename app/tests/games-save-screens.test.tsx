import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import type { ReactNode } from "react";
import type { SaveGithub } from "../src/lib/games/save-engine";
import { act } from "./helpers/picker-dom";
import {
  answerSaves,
  type FakeSaves,
  fakeSaves,
  LAPTOP,
  saveBackup,
  saveStatus,
} from "./helpers/save-engine";

let data: FakeSaves;
const callbacks: ((event: unknown) => void)[] = [];
const listeners: ((event: unknown) => void)[] = [];
Object.assign(globalThis, { isTauri: true, MutationObserver: window.MutationObserver });
Object.assign(window, {
  isTauri: true,
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { windowLabel: "main", label: "main" },
    },
    invoke: async (command: string, args: any) => {
      if (command === "plugin:event|listen" && args.event === "games:saves-changed")
        listeners.push(callbacks[args.handler - 1]);
      return answerSaves(data, command, args);
    },
    transformCallback: (run: (event: unknown) => void) => {
      callbacks.push(run);
      return callbacks.length;
    },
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
const { ConfirmActionModal } = await import("../src/components/confirm-action-modal");
const { GameSaveBackupsModal } = await import("../src/views/games/game-save-backups");
const { GameSavesPanel } = await import("../src/views/settings/game-saves-panel");
const { GameSaveGithub } = await import("../src/views/settings/game-saves-github");
const { GameSaveNotice } = await import("../src/views/games/game-save-notice");
const { default: en } = await import("../src/lib/i18n/locales/en");
const say = (key: string, vars: Record<string, string | number> = {}) =>
  Object.entries(vars).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    (en as Record<string, string>)[key],
  );

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  listeners.length = 0;
  data = fakeSaves();
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => act(() => root.unmount()));
const show = (node: ReactNode) =>
  act(async () => {
    root.render(
      <SettingsProvider>
        <ProfilesProvider>
          {node}
          <ConfirmActionModal />
        </ProfilesProvider>
      </SettingsProvider>,
    );
  });
const dialog = (gameId = "a") =>
  show(<GameSaveBackupsModal target={{ gameId }} name="Lantern Bay" onClose={() => {}} />);
const page = () => document.body.textContent ?? "";
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const button = (name: string) =>
  buttons().find((one) => (one.getAttribute("aria-label") ?? one.textContent)?.trim() === name);
const press = async (name: string) => {
  const one = button(name);
  assert.ok(
    one && !one.disabled,
    `no button "${name}" in: ${buttons().map((b) => b.getAttribute("aria-label") ?? b.textContent)}`,
  );
  await act(async () => one.click());
};
const sent = (command: string) =>
  data.calls.filter((call) => call.command === `games_saves_${command}`).map((call) => call.args);
/** What the engine tells the window. An empty profile means everyone. */
const news = (profile = "") =>
  act(async () => {
    for (const run of listeners) run({ event: "x", id: 1, payload: { profile } });
    await new Promise((done) => setTimeout(done, 550));
  });
const answer = async (name: string) => {
  const one = [
    ...document.querySelectorAll<HTMLButtonElement>(
      "[role=dialog] button, [role=alertdialog] button",
    ),
  ].filter((b) => b.textContent === name);
  assert.ok(one.length, name);
  await act(async () => one.at(-1)!.click());
};
const github = (part: Partial<SaveGithub> = {}): SaveGithub => ({
  state: "off",
  waiting: 0,
  waitingBytes: 0,
  tooBig: 0,
  ...part,
});
const pressRestore = async () => {
  const one = buttons().find((b) => b.dataset.saveReview);
  assert.ok(one);
  await act(async () => one.click());
};

test("a restore shows what happens first, and can be undone", async () => {
  data.overview.games = [saveStatus({ gameId: "a", backups: 2 })];
  data.backups.a = [
    saveBackup({ id: "new", current: true }),
    saveBackup({ id: "old", device: LAPTOP, label: "Before the boss" }),
    saveBackup({ id: "undo", kind: "beforeRestore" }),
  ];
  await dialog();
  // The saves of now can't be put back over themselves.
  assert.equal(buttons().filter((one) => one.dataset.saveReview).length, 2);
  await pressRestore();
  assert.equal(sent("restore").length, 0);
  assert.ok(page().includes(say("games.saves.copyFirst")));
  assert.ok(page().includes("C:\\Saves"));
  assert.ok(page().includes("Laptop"));
  await press(say("games.saves.restore"));
  assert.equal(sent("restore")[0].token, "token");
  assert.ok(page().includes(say("games.saves.restored")));
  await press(say("games.saves.undo"));
  assert.equal(sent("plan").at(-1)!.backupId, "undo");
});

test("a restore that went wrong says the saves are back, and why", async () => {
  data.overview.games = [saveStatus({ gameId: "a" })];
  data.backups.a = [saveBackup({ id: "old" })];
  data.receipt = { outcome: "putBack", problem: "save_space", files: 0, bytes: 0 };
  await dialog();
  await pressRestore();
  await press(say("games.saves.restore"));
  assert.ok(page().includes(say("games.saves.putBack")));
  assert.ok(page().includes(say("games.saves.problem.save_space")));
  assert.ok(!button(say("games.saves.undo")));
});

test("while the game runs nothing is restored, and the reason is on screen", async () => {
  data.overview.games = [saveStatus({ gameId: "a" })];
  data.backups.a = [saveBackup({ id: "old" })];
  data.refuse.restore = "save_running";
  await dialog();
  await pressRestore();
  await press(say("games.saves.restore"));
  assert.equal(
    document.querySelector("[role=alert]")?.textContent,
    say("games.saves.problem.save_running"),
  );
  // A new look is needed: the plan can't be used twice.
  assert.ok(!button(say("games.saves.restore")));
});

test("saves from the other kind of computer are not put back, only saved to a folder", async () => {
  data.overview.games = [saveStatus({ gameId: "a" })];
  data.backups.a = [saveBackup({ id: "old", device: LAPTOP })];
  data.plans.old = { token: "", cross: "unknown" };
  data.picked = "D:\\Out";
  await dialog();
  await pressRestore();
  assert.ok(page().includes(say("games.saves.cross", { os: "Mac" })));
  assert.ok(!button(say("games.saves.restore")));
  await press(say("games.saves.copyOut"));
  assert.equal(sent("export")[0].folder, "D:\\Out");
});

test("a folder this computer doesn't know is asked for before a restore", async () => {
  data.overview.games = [saveStatus({ gameId: "a" })];
  data.backups.a = [saveBackup({ id: "old" })];
  data.plans.old = { token: "", folders: [{ index: 0, original: "E:\\Gone", files: 1 }] };
  data.picked = "D:\\Here";
  await dialog();
  await pressRestore();
  assert.ok(page().includes("E:\\Gone"));
  assert.ok(!button(say("games.saves.restore")));
  data.plans.old = {};
  await press(say("games.saves.chooseFolder"));
  assert.deepEqual(sent("plan").at(-1)!.choices, [{ index: 0, path: "D:\\Here" }]);
  assert.ok(button(say("games.saves.restore")));
});

test("no folder is used before the person ticks one", async () => {
  data.overview.games = [
    saveStatus({
      gameId: "a",
      state: "ask",
      suggestions: [
        { path: "C:\\One", files: 2, bytes: 1, changedAt: 1 },
        { path: "C:\\Two", files: 2, bytes: 1, changedAt: 1 },
      ],
    }),
  ];
  await dialog();
  assert.ok(button(say("games.saves.useFolder"))!.disabled);
  assert.ok(!button(say("games.backups.create")));
  await act(async () =>
    [...document.querySelectorAll<HTMLInputElement>("input[type=checkbox]")][1].click(),
  );
  await press(say("games.saves.useFolder"));
  assert.deepEqual(sent("choose_folders")[0].paths, ["C:\\Two"]);
  assert.ok(button(say("games.backups.create")));
});

test('folders Pier found are offered too after "Not now", and when the folder is changed', async () => {
  const suggestions = [{ path: "C:\\One", files: 2, bytes: 1, changedAt: 1 }];
  data.overview.games = [
    saveStatus({ gameId: "a", state: "notFound", suggestions }),
    saveStatus({
      gameId: "b",
      suggestions,
      folders: [{ path: "C:\\Old", kind: "list", part: false, exists: true }],
    }),
  ];
  const tick = () =>
    act(async () => document.querySelector<HTMLInputElement>("fieldset input")!.click());
  await dialog("a");
  await tick();
  await press(say("games.saves.useFolder"));
  await act(() => root.unmount());
  root = createRoot(document.getElementById("root")!);
  await dialog("b");
  assert.ok(!document.querySelector("fieldset"));
  await press(say("games.saves.change"));
  await tick();
  await press(say("games.saves.useFolder"));
  assert.deepEqual(
    sent("choose_folders").map((one) => [one.gameId, one.paths]),
    [
      ["a", ["C:\\One"]],
      ["b", ["C:\\One"]],
    ],
  );
  assert.ok(!document.querySelector("fieldset"));
});

test("with new saves on two computers the person picks", async () => {
  const other = { backupId: "theirs", device: LAPTOP, createdAt: 5 };
  data.overview.games = [saveStatus({ gameId: "a", state: "conflict", other })];
  data.backups.a = [saveBackup({ id: "theirs", device: LAPTOP })];
  await dialog();
  await press(say("games.saves.useTheirs", { device: "Laptop" }));
  // Even then it is shown first.
  assert.equal(sent("restore").length, 0);
  await press(say("common.back"));
  await press(say("games.saves.keepMine"));
  assert.equal(sent("keep_mine").length, 1);
});

test("registry games say it plainly and offer no backup", async () => {
  data.overview.games = [saveStatus({ gameId: "a", state: "registry", registry: ["HKCU\\A"] })];
  await dialog();
  assert.ok(page().includes(say("games.saves.registryNote")));
  assert.ok(!button(say("games.backups.create")));
});

test("only backups that may go can be deleted, after a question", async () => {
  data.overview.games = [saveStatus({ gameId: "a" })];
  data.backups.a = [
    saveBackup({ id: "newest", createdAt: 3 }),
    saveBackup({ id: "older", createdAt: 2 }),
    saveBackup({ id: "classic", createdAt: 1, classic: true }),
  ];
  await dialog();
  const more = () => buttons().filter((one) => one.hasAttribute("aria-expanded"));
  const may = [];
  for (let i = 0; i < 3; i++) {
    await act(async () => more()[i].click());
    may.push(!!button(say("common.delete")));
  }
  assert.deepEqual(may, [false, true, false]);
  await act(async () => more()[1].click());
  await press(say("common.delete"));
  assert.equal(sent("delete").length, 0);
  const answers = [
    ...document.querySelectorAll<HTMLButtonElement>(
      "[role=dialog] button, [role=alertdialog] button",
    ),
  ];
  await act(async () =>
    answers
      .filter((one) => one.textContent === say("common.delete"))
      .at(-1)!
      .click(),
  );
  assert.equal(sent("delete")[0].backupId, "older");
});

test("a very long list is read whole and shown in parts", async () => {
  data.overview.games = [saveStatus({ gameId: "a" })];
  data.backups.a = Array.from({ length: 450 }, (_, i) =>
    saveBackup({ id: `${i}`, createdAt: 1e12 - i }),
  );
  await dialog();
  await act(async () => {});
  assert.deepEqual(
    sent("list").map((one) => one.offset),
    [0, 200, 400],
  );
  const rows = () => document.querySelectorAll("[data-save-review]").length;
  assert.equal(rows(), 60);
  await press(say("games.saves.more"));
  assert.equal(rows(), 120);
});

test("the page: a server that is off, what waits, and stopping leaves the rest", async () => {
  data.overview.lowSpace = true;
  data.overview.places = [
    {
      id: "nas",
      path: "\\\\server\\saves",
      state: "away",
      waiting: 6,
      waitingBytes: 1,
      lastSeenAt: 1,
    },
  ];
  data.overview.games = [
    saveStatus({ gameId: "a", name: "Tide Runner", state: "ask" }),
    saveStatus({ gameId: "b", name: "Lantern Bay", backups: 2, lastBackupAt: 5 }),
  ];
  await show(<GameSavesPanel />);
  assert.ok(page().includes(say("games.saves.covered", { done: 1, total: 2 })));
  assert.ok(page().includes(say("games.saves.place.away", { count: 6 })));
  assert.ok(page().includes(say("games.saves.low")));
  assert.ok(button(say("games.saves.openNamed", { name: "Tide Runner" })));
  assert.ok(!button(say("games.saves.openNamed", { name: "Lantern Bay" })));
  await press("Try again");
  assert.equal(sent("retry_places").length, 1);
  data.refuse.add_place = "save_nested";
  data.picked = "C:\\Pier";
  await press(say("games.saves.chooseFolder"));
  assert.ok(page().includes(say("games.saves.problem.save_nested")));
  assert.equal(document.querySelectorAll("[role=switch][aria-checked=true]").length, 1);
});

test("saves nobody can place say why they aren't backed up, and where their copy is", async () => {
  data.overview.games = [
    saveStatus({ gameId: "a", name: "Tide Runner", state: "changed", unsure: { copiedAt: 5 } }),
    saveStatus({ gameId: "b", name: "Lantern Bay", state: "changed", unsure: {} }),
    saveStatus({ gameId: "c", name: "Moss Road", state: "changed" }),
  ];
  data.elsewhere.games = [
    {
      owner: "f".repeat(64),
      ownerName: "The engine's own words",
      own: false,
      nobody: true,
      key: "a",
      gameId: "a",
      name: "Tide Runner",
      backups: 1,
      lastBackupAt: 5,
      devices: [LAPTOP],
    },
  ];
  await show(<GameSavesPanel />);
  for (const key of ["state.unsureCopied", "state.unsureKnown", "state.changed", "unsureOwner"])
    assert.ok(page().includes(say(`games.saves.${key}`)), key);
  assert.ok(!page().includes("The engine's own words"));
});

test("the page works again after the first look failed", async () => {
  data.refuse.overview = "save_read";
  await show(<GameSavesPanel />);
  assert.equal(
    document.querySelector("[role=alert]")?.textContent,
    say("games.saves.problem.save_read"),
  );
  data.refuse = {};
  await press("Try again");
  assert.ok(!document.querySelector("[role=alert]"));
  assert.ok(page().includes(say("games.saves.noGames")));
});

test("a newer app changed the saves: the page and the window say so, and nothing else", async () => {
  data.overview.notice = "save_newer";
  for (const one of ["list", "set_settings"]) data.refuse[one] = "save_newer";
  const why = say("games.saves.problem.save_newer");
  await show(<GameSavesPanel />);
  assert.equal(document.querySelector("[role=alert]")?.textContent, why);
  assert.ok(!page().includes(say("games.saves.noGames")));
  assert.ok(!document.querySelector("[role=switch]"));
  await dialog();
  assert.equal(page().split(why).length, 2);
  assert.ok(!page().includes(say("games.saves.notInLibrary")));
});

test("damaged settings: one line on top, and the page works as always", async () => {
  data.overview.notice = "save_settings";
  data.overview.games = [saveStatus({ gameId: "a", name: "Tide Runner" })];
  await show(<GameSavesPanel />);
  assert.ok(page().includes(say("games.saves.problem.save_settings")));
  assert.ok(page().includes("Tide Runner"));
  assert.ok(document.querySelector("[role=switch]"));
  data.overview.notice = null;
  await news();
  assert.ok(!page().includes(say("games.saves.problem.save_settings")));
});

test("a game's page only speaks up when there is something to answer", async () => {
  data.overview.games = [saveStatus({ gameId: "a" }), saveStatus({ gameId: "b", state: "ask" })];
  let opened = 0;
  await show(<GameSaveNotice gameId="a" active open={() => opened++} />);
  assert.ok(!document.querySelector("[role=status]"));
  await show(<GameSaveNotice gameId="b" active open={() => opened++} />);
  assert.ok(page().includes(say("games.saves.state.ask")));
  await press(say("games.backups.title"));
  assert.equal(opened, 1);
});

test("after a restore that was cut off the person goes back or says these are right", async () => {
  data.overview.games = [
    saveStatus({ gameId: "a", state: "problem", problem: "save_recovery", undo: "undo" }),
  ];
  data.backups.a = [saveBackup({ id: "undo", kind: "beforeRestore" })];
  await dialog();
  assert.ok(page().includes(say("games.saves.problem.save_recovery")));
  // It would be refused.
  assert.ok(!button(say("games.backups.create")));
  await press(say("games.saves.undo"));
  assert.equal(sent("plan")[0].backupId, "undo");
  await press(say("common.back"));
  await press(say("games.saves.keepMine"));
  assert.equal(sent("keep_mine").length, 1);
  assert.ok(button(say("games.backups.create")));
});

test("a restore that worked but couldn't be written down says both, and can be undone", async () => {
  data.overview.games = [saveStatus({ gameId: "a" })];
  data.backups.a = [saveBackup({ id: "old" })];
  data.receipt = { outcome: "restored", problem: "save_space", files: 1, bytes: 1, undo: "undo" };
  await dialog();
  await pressRestore();
  await press(say("games.saves.restore"));
  assert.ok(page().includes(say("games.saves.restored")));
  assert.ok(page().includes(say("games.saves.problem.save_space")));
  assert.ok(button(say("games.saves.undo")));
});

test("news for everyone reaches the page: a server that is back says so by itself", async () => {
  const place = { id: "nas", path: "N:\\", waiting: 0, waitingBytes: 0 };
  data.overview.places = [{ ...place, state: "away" }];
  await show(<GameSavesPanel />);
  assert.ok(page().includes(say("games.saves.place.awayNone")));
  data.overview.places = [{ ...place, state: "ready" }];
  await news("someone else");
  assert.ok(page().includes(say("games.saves.place.awayNone")));
  await news();
  assert.ok(page().includes(say("games.saves.place.ready")));
});

test("an app without GitHub doesn't mention it", async () => {
  await show(<GameSavesPanel />);
  assert.ok(!page().includes("GitHub"));
});

test("GitHub is asked for first, shows its code, and says by itself when it works", async () => {
  data.overview.github = github();
  await show(<GameSavesPanel />);
  await press("Connect");
  // What it means is on screen before anything is sent.
  assert.equal(sent("connect_github").length, 0);
  assert.ok(page().includes(say("games.saves.github.connectNote")));
  await answer("Connect");
  assert.equal(sent("connect_github").length, 1);
  assert.ok(page().includes("WXYZ-1234"));
  await press("Copy code");
  assert.ok(
    data.calls.some(
      (call) => call.command.includes("write_text") && call.args.text === "WXYZ-1234",
    ),
  );
  const looked = sent("elsewhere").length;
  data.overview.github = github({ state: "ready", login: "someone" });
  await news();
  assert.ok(!page().includes("WXYZ-1234"));
  assert.ok(page().includes(say("games.saves.place.ready")));
  // Games of other computers may be there now.
  assert.ok(sent("elsewhere").length > looked);
  await press(say("games.saves.stop"));
  assert.ok(page().includes(say("games.saves.github.stopNote")));
  assert.equal(sent("disconnect_github").length, 0);
  await answer(say("games.saves.stop"));
  assert.equal(sent("disconnect_github").length, 1);
});

test("waiting for the code can be given up, and a failed start says why next to GitHub", async () => {
  data.overview.github = github();
  data.refuse.connect_github = "save_away";
  await show(<GameSavesPanel />);
  await press("Connect");
  await answer("Connect");
  assert.deepEqual(
    [...document.querySelectorAll("[role=alert]")].map((one) => one.textContent),
    [say("games.saves.github.away")],
  );
  data.refuse = {};
  await press("Connect");
  await answer("Connect");
  assert.ok(!document.querySelector("[role=alert]"));
  await press(say("common.cancel"));
  assert.equal(sent("disconnect_github").length, 1);
  assert.ok(!page().includes("WXYZ-1234"));
});

test("GitHub: signing in again, trying again and what is too big", async () => {
  data.overview.github = github({ state: "signIn", login: "someone" });
  await show(<GameSavesPanel />);
  assert.ok(button(say("games.saves.github.again")));
  assert.ok(button(say("games.saves.stop")));
  data.overview.github = github({ state: "notOurs", problem: "save_public", tooBig: 2 });
  await news();
  assert.ok(page().includes(say("games.saves.problem.save_public")));
  assert.ok(page().includes(say("games.saves.github.tooBig", { count: 2 })));
  await press("Try again");
  assert.equal(sent("retry_places").length, 1);
});

test("a game says what isn't on GitHub, and that a deleted backup stays in its history", async () => {
  data.overview.github = github({ state: "ready" });
  data.overview.games = [
    saveStatus({ gameId: "a", tooBig: { path: "world.dat", bytes: 200_000_000 } }),
  ];
  data.backups.a = [
    saveBackup({ id: "newest" }),
    saveBackup({ id: "there", places: ["github"] }),
    saveBackup({ id: "only" }),
  ];
  data.away = ["github", "N:\\"];
  await dialog();
  assert.ok(page().includes(say("games.saves.github.gameTooBig", { path: "world.dat" })));
  assert.ok(page().includes(say("games.saves.mayMiss", { path: "GitHub, N:\\" })));
  assert.equal(page().split(say("games.saves.notCopied")).length - 1, 2);
  for (const [row, history] of [
    [1, true],
    [2, false],
  ] as const) {
    const more = buttons().filter((one) => one.hasAttribute("aria-expanded"))[row];
    await act(async () => more.click());
    await press(say("common.delete"));
    assert.equal(page().includes(say("games.saves.github.history")), history);
    await answer(say("common.cancel"));
  }
});

test("a child sees that GitHub is used, and nothing to press or type", async () => {
  await show(
    <GameSaveGithub
      github={github({ state: "away", waiting: 1 })}
      saves={{} as never}
      child={true}
    />,
  );
  assert.ok(page().includes("GitHub"));
  assert.equal(buttons().length, 0);
  for (const state of ["off", "approving"] as const) {
    await show(<GameSaveGithub github={github({ state })} saves={{} as never} child={true} />);
    assert.ok(!page().includes("GitHub"));
  }
});

// Last: the child's profile stays open.
test("a child sees and restores backups, but can't pick folders, copy out or delete", async () => {
  let people!: ReturnType<typeof useProfiles>;
  const People = () => ((people = useProfiles()), null);
  await show(<People />);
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
  data.overview.places = [{ id: "nas", path: "N:\\", state: "away", waiting: 1, waitingBytes: 1 }];
  data.overview.games = [
    saveStatus({
      gameId: "a",
      backups: 2,
      folders: [{ path: "C:\\Mine", kind: "list", part: false, exists: true }],
    }),
    saveStatus({ gameId: "b", state: "ask" }),
  ];
  data.elsewhere.games = [
    {
      owner: "x",
      ownerName: "Someone else",
      nobody: false,
      own: false,
      key: "k",
      name: "Not theirs",
      backups: 1,
      lastBackupAt: 1,
      devices: [LAPTOP],
    },
  ];
  data.backups.a = [saveBackup({ id: "1" }), saveBackup({ id: "2" })];
  await show(<GameSavesPanel />);
  for (const name of ["games.saves.chooseFolder", "games.saves.stop", "games.saves.refreshList"])
    assert.ok(!button(say(name)), name);
  assert.ok(!page().includes("Not theirs"));
  for (const one of document.querySelectorAll("[role=switch]"))
    await act(async () => (one as HTMLElement).click());
  assert.equal(sent("set_settings").length, 0);
  await dialog();
  assert.equal((sent("list")[0].profile as { child: boolean }).child, true);
  assert.equal(buttons().filter((one) => one.dataset.saveReview).length, 2);
  assert.ok(!button(say("games.saves.change")));
  assert.equal(document.querySelectorAll("[aria-expanded]").length, 0);
  assert.ok(button(say("games.backups.create")));
});

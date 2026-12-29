import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test, { after } from "node:test";
import { JSDOM, VirtualConsole } from "jsdom";
import { act, type ReactNode } from "react";
import ts from "typescript";
import "./_indexeddb-stub.ts";

// A made-up desktop app. What is in `refused` can't be written: a file, or a text in one of the
// browser's databases.
let reloads = 0;
const virtualConsole = new VirtualConsole();
// jsdom has no pages to load, and says so when the app starts again.
virtualConsole.on("jsdomError", () => void reloads++);
const dom = new JSDOM('<!doctype html><div id="root"></div>', {
  url: "http://localhost/",
  virtualConsole,
});
const refused = new Set<string>();
let file = "";
type Told = (event: { event: string; id: number; payload: string }) => void;
const callbacks: Told[] = [];
const heard = new Map<string, number>();
const invoke = async (name: string, args?: { event: string; handler: number }) => {
  if (name === "plugin:event|listen") return void heard.set(args!.event, args!.handler);
  if (name === "lan_ip") return "192.168.0.9";
  if (name === "backup_desk_open") return { port: 1, word: "w" };
  if (name === "secrets_read") return "{}";
  if (name === "plugin:fs|exists") return false;
  if (name === "plugin:dialog|open") return "/made/up/pier.harbx";
  if (name === "plugin:fs|read_text_file") return new TextEncoder().encode(file).buffer;
  if (refused.has(name)) throw "disk full";
  return null;
};
const metadata = {
  currentWindow: { label: "main" },
  currentWebview: { label: "main", windowLabel: "main" },
};
Object.assign(dom.window, {
  indexedDB,
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  __TAURI_INTERNALS__: {
    invoke,
    metadata,
    transformCallback: (told: Told) => callbacks.push(told) - 1,
  },
});
const setItem = dom.window.Storage.prototype.setItem;
dom.window.Storage.prototype.setItem = function (key: string, value: string) {
  if (refused.has(key)) throw new dom.window.DOMException("full", "QuotaExceededError");
  setItem.call(this, key, value);
};
for (const [name, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  localStorage: dom.window.localStorage,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  DOMException: dom.window.DOMException,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MutationObserver: dom.window.MutationObserver,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: (work: () => void) => setTimeout(work, 0),
  cancelAnimationFrame: clearTimeout,
  CSS: { escape: (text: string) => text },
  IS_REACT_ACT_ENVIRONMENT: true,
}))
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
// Node can't read these by itself: their classes name fields between the brackets.
const SHORT_FIELDS = /constructor\([^)]*\b(?:public|private|protected|readonly) /;
const hasShortFields = (url: string) =>
  url.includes("/src/") &&
  url.endsWith(".ts") &&
  SHORT_FIELDS.test(readFileSync(new URL(url), "utf8"));
/** The Home of a device that has loaded nothing. */
const EMPTY_HOME = `
  import { safeHomeRows } from "../bp-home-rows";
  const home = { custom: safeHomeRows(null), all: [], rows: new Map(), own: [], plain: [] };
  export const useBpHomeEdit = () => ({ ...home, nameOf: (key) => key, save() {} });
`;
const compiled = (url: URL) =>
  ts.transpileModule(readFileSync(url, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
// The settings icons are pictures that only the bundler can list.
registerHooks({
  load: (url, context, next) =>
    url.endsWith("/settings/set-icon.tsx")
      ? {
          format: "module",
          shortCircuit: true,
          source:
            "export const SetIcon = () => null; export const setIconComponent = () => SetIcon;",
        }
      : url.endsWith("/use-bp-home-edit.ts")
        ? { format: "module", shortCircuit: true, source: EMPTY_HOME }
        : hasShortFields(url)
          ? { format: "module", shortCircuit: true, source: compiled(new URL(url)) }
          : next(url, context),
});

const { createRoot } = await import("react-dom/client");
const { BackupRow } = await import("../src/views/settings/backup-row.tsx");
const { BpBackup } = await import("../src/views/big-picture/phone/bp-backup.tsx");
const { BpCustomizeHome } =
  await import("../src/views/big-picture/home-edit/bp-customize-home.tsx");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { KeptHomesGroup } = await import("../src/views/settings/library-panel/kept-homes-group.tsx");
const { dispatchTvNav } = await import("../src/lib/keyboard-navigation.ts");
const { applyBackup, backupOf, buildBackup, parseBackup, strangersIn } =
  await import("../src/lib/backup.ts");
const { finishRestore, restoreBackup } = await import("../src/lib/backup-finish.ts");
const { releaseRoster } = await import("../src/lib/restored-roster.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");
const { readRestoreNote, restoreMissing } = await import("../src/lib/restore-missing.ts");
const { getSecret, loadSecrets } = await import("../src/lib/secret-store.ts");
await loadSecrets();

// Every database write goes through the same stand-in.
const probe = await new Promise<IDBDatabase>((done) => {
  const request = indexedDB.open("probe", 1);
  request.onupgradeneeded = () => void request.result.createObjectStore("probe");
  request.onsuccess = () => done(request.result);
});
const stand = Object.getPrototypeOf(probe.transaction("probe", "readwrite").objectStore("probe"));
const put = stand.put;
stand.put = function (value: unknown, key: string) {
  if (refused.has(key)) throw new Error("no room");
  return put.call(this, value, key);
};
stand.clear = function () {
  this.data.clear();
  return this.get("");
};

const root = createRoot(dom.window.document.getElementById("root")!);
after(() => dom.window.close());

const ANA = "p_aaaa_1";
const PEOPLE = JSON.stringify({
  activeId: ANA,
  profiles: [{ id: ANA, name: "Ana", isPrimary: true }],
});
const WATCHLIST = `harbor.watchlist.v1.${ANA}`;
const FONT = "data:font/woff2;base64,d09GMgABAAAA";
const PICTURE = "data:image/png;base64,iVBORw0KGgo=";
file = JSON.stringify({
  format: "harbor-backup",
  version: 1,
  app: "1.6.1",
  exportedAt: "2026-12-20T18:00:00Z",
  data: {
    "harbor.profiles.v1": PEOPLE,
    "harbor.theme": "dark",
    [WATCHLIST]: '[{"id":"tt1","name":"Harbor Lights"}]',
    "harbor.trakt.session.v1": '{"made":"up"}',
  },
  bgImages: { [ANA]: PICTURE },
  fonts: { abc12345: FONT },
  music: { [ANA]: "liked songs" },
});
const backup = () => {
  const read = parseBackup(file);
  assert.ok(read.ok);
  return read.backup;
};
const said = (text: string, vars?: Record<string, string>) =>
  text.replace("{parts}", vars?.parts ?? "");
const start = (...cannot: string[]) => {
  refused.clear();
  releaseRoster();
  localStorage.clear();
  localStorage.setItem("harbor.profiles.v1", PEOPLE);
  for (const one of cannot) refused.add(one);
};

const CASES: [string, string, string][] = [
  ["a Music library", "music_backup_restore", "music"],
  ["a background picture", `bg_${ANA}`, "pictures"],
  ["a font", "abc12345", "fonts"],
  ["a list", WATCHLIST, "lists"],
  ["a sign-in", "secrets_write", "signIns"],
];
for (const [what, refuses, part] of CASES)
  test(`${what} that can't be put back is told, and the rest comes back`, async () => {
    start(refuses);
    const given = backup();
    // One that is known already would not be written again.
    given.data["harbor.trakt.session.v1"] = JSON.stringify({ made: what });
    assert.deepEqual(await applyBackup(given), [part]);
    assert.equal(localStorage.getItem("harbor.theme"), "dark");
    if (part !== "lists") assert.match(localStorage.getItem(WATCHLIST) ?? "", /Harbor Lights/);
  });

test("a cache that found no room is not worth a word", async () => {
  start("harbor.manga.cache.v1");
  const given = backup();
  given.data["harbor.manga.cache.v1"] = "{}";
  assert.deepEqual(await applyBackup(given), []);
});

test("nothing is said when everything came back", async () => {
  start();
  assert.deepEqual(await applyBackup(backup()), []);
  assert.equal(restoreMissing([], said), "");
});

test("several are one sentence, each named once", () => {
  assert.equal(
    restoreMissing(["fonts", "music", "pictures", "music"], said),
    "The backup is restored, but this could not be put back: music, pictures, and fonts.",
  );
});

test("a restore finished while the app starts leaves a note for the backup page", async () => {
  start();
  // Kept aside, and then the app was closed in the middle of it.
  let ended = () => {};
  const closed = new Promise<void>((done) => (ended = done));
  const kept = await new Promise<IDBDatabase>((done) => {
    const request = indexedDB.open("pier-restore", 1);
    request.onupgradeneeded = () => void request.result.createObjectStore("backup");
    request.onsuccess = () => done(request.result);
  });
  const work = kept.transaction("backup", "readwrite");
  work.objectStore("backup").put(backup(), "backup");
  work.oncomplete = () => ended();
  await closed;
  localStorage.setItem("pier.restore.open.v1", "1");
  refused.add("abc12345");
  assert.equal(await finishRestore(), true);
  assert.deepEqual(readRestoreNote(), ["fonts"]);

  await act(async () => root.render(<Page />));
  assert.match(page(), /this could not be put back: fonts\./);
  assert.deepEqual(readRestoreNote(), []);
});

const Page = () => (
  <ProfilesProvider>
    <SettingsProvider>
      <AuthProvider>
        <BackupRow />
      </AuthProvider>
    </SettingsProvider>
  </ProfilesProvider>
);
const page = () => dom.window.document.body.textContent ?? "";
const press = (name: string) =>
  act(async () => {
    const buttons = [...dom.window.document.querySelectorAll("button")];
    const button = buttons.find((one) => one.textContent === name);
    assert.ok(button, `no button ${name}`);
    button.click();
    await new Promise((done) => setTimeout(done, 150));
  });

test("the page says it before the app starts again", async () => {
  start("music_backup_restore", "abc12345");
  await act(async () => root.render(<Page key="again" />));
  reloads = 0;
  await press("Restore");
  await press("Restore and reload");
  assert.match(page(), /this could not be put back: music and fonts\./);
  assert.equal(reloads, 0);
  await press("Reload");
  assert.equal(reloads, 1);
});

test("with nothing missing the app starts again by itself", async () => {
  start();
  await act(async () => root.render(<Page key="whole" />));
  reloads = 0;
  await press("Restore");
  await press("Restore and reload");
  assert.doesNotMatch(page(), /could not be put back/);
  assert.equal(reloads, 1);
  assert.deepEqual(await restoreBackup(backup()), []);
});

test("the list of own video files that can't be written is told", async () => {
  const FILES = "harbor.library.local.v1";
  start(FILES, "entries");
  const given = backup();
  given.data = {
    [FILES]: JSON.stringify([
      { id: "1", path: "/v/a.mkv", filename: "a.mkv", title: "A", type: "movie", addedAt: 1 },
    ]),
  };
  const only = { ...given, bgImages: undefined, fonts: undefined, music: undefined };
  const held = stand.put;
  stand.put = () => {
    throw new Error("no room");
  };
  try {
    assert.deepEqual(await applyBackup(only), ["lists"]);
  } finally {
    stand.put = held;
  }
  refused.clear();
  assert.deepEqual(await applyBackup(only), []);
});

test("what belongs to somebody who isn't here is told", async () => {
  const GONE = "p_zzzz_9";
  const list = '[{"id":"tt2","name":"Quiet Water"}]';
  const told = (change: (file: ReturnType<typeof backup>) => void) => {
    start();
    const given = { ...backup(), bgImages: undefined, fonts: undefined, music: undefined };
    given.data = { [WATCHLIST]: list };
    change(given);
    return applyBackup(given);
  };
  assert.deepEqual(await told(() => {}), []);
  assert.deepEqual(await told((one) => (one.music = { [GONE]: "songs" })), ["music"]);
  assert.deepEqual(await told((one) => (one.bgImages = { [GONE]: PICTURE })), ["pictures"]);
  const lists = `harbor.watchlist.v1.${GONE}`;
  assert.deepEqual(await told((one) => (one.data[lists] = list)), ["lists"]);
  assert.deepEqual(await told((one) => (one.data[lists] = "[]")), []);
  const signIn = `harbor.trakt.session.v1.${GONE}`;
  assert.deepEqual(await told((one) => (one.data[signIn] = '{"made":"up"}')), ["signIns"]);
  // The file of one person who isn't here is for who is open, so nothing of it is left out.
  const alone = (one: ReturnType<typeof backup>) => {
    one.data = { [lists]: list, [signIn]: '{"made":"up"}' };
    one.bgImages = { [GONE]: PICTURE };
    one.music = { [GONE]: "songs" };
  };
  assert.deepEqual(await told(alone), []);
});

test("Music in a version without it is told", async () => {
  const page = dom.window as unknown as { __TAURI_INTERNALS__?: unknown };
  const app = page.__TAURI_INTERNALS__;
  start();
  delete page.__TAURI_INTERNALS__;
  try {
    assert.deepEqual(await applyBackup({ ...backup(), fonts: undefined }), ["music"]);
    assert.deepEqual(await applyBackup({ ...backup(), fonts: undefined, music: undefined }), []);
  } finally {
    page.__TAURI_INTERNALS__ = app;
  }
});

/** A page of the television. */
const onTv = async (what: ReactNode) => {
  const screen = dom.window.document.createElement("div");
  screen.setAttribute("data-bp-root", "");
  dom.window.document.querySelector("[data-bp-root]")?.remove();
  dom.window.document.body.append(screen);
  await act(async () => root.render(null));
  await act(async () => {
    root.render(
      <ProfilesProvider>
        <SettingsProvider>
          <AuthProvider>{what}</AuthProvider>
        </SettingsProvider>
      </ProfilesProvider>,
    );
    await new Promise((done) => setTimeout(done, 300));
  });
};
const windows = () =>
  [...dom.window.document.querySelectorAll('[role="dialog"]')].map((one) =>
    one.getAttribute("aria-label"),
  );
const sendFromPhone = () =>
  act(async () => {
    const event = "backup-desk://file";
    callbacks[heard.get(event)!]({ event, id: 1, payload: file });
    await new Promise((done) => setTimeout(done, 20));
  });

test("a second file from the phone can be turned down or restored on the TV", async () => {
  start("abc12345");
  await onTv(<BpBackup onBack={() => {}} />);
  reloads = 0;
  await sendFromPhone();
  await press("Restore");
  assert.deepEqual(windows(), ["Backup restored"]);
  await sendFromPhone();
  assert.equal(windows().length, 2);
  await press("Cancel");
  assert.deepEqual(windows(), ["Backup restored"]);
  await sendFromPhone();
  refused.clear();
  assert.equal(reloads, 0);
  await press("Restore");
  assert.equal(reloads, 1);
});

test("the TV offers a new PIN for a grown-up who had one, and Later starts it again (BUG 714)", async () => {
  start();
  const held = JSON.parse(PEOPLE);
  held.profiles[0].passwordHash = "a PIN";
  localStorage.setItem(PROFILES_KEY, JSON.stringify(held));
  await act(async () => root.render(<Page key="written by Pier" />));
  const usual = file;
  file = JSON.stringify(await buildBackup());
  try {
    // A new TV: who is known there keeps the PIN, or none.
    releaseRoster();
    localStorage.clear();
    await onTv(<BpBackup onBack={() => {}} />);
    reloads = 0;
    await sendFromPhone();
    await press("Restore");
    assert.deepEqual(windows(), ["Backup restored"]);
    assert.equal(reloads, 0);
    await press("Set Ana's PIN now");
    assert.deepEqual(windows(), ["Set a PIN for Ana"]);
    await act(async () =>
      dom.window.document.querySelector<HTMLElement>('[aria-label="Back"]')!.click(),
    );
    await press("Later");
    assert.equal(reloads, 1);
  } finally {
    file = usual;
  }
});

test("a kept Home goes after a second press on the TV", async () => {
  start();
  const home = { id: "k1", at: 1, rows: { hidden: ["cw"] } };
  localStorage.setItem("harbor.settings.shared", JSON.stringify({ keptHomes: [home] }));
  await onTv(<BpCustomizeHome onBack={() => {}} />);
  const kept = () => localStorage.getItem("harbor.settings.shared")!.includes('"k1"');
  assert.ok(kept());
  const open = async () => {
    await press("Kept Homes");
    const buttons = [...dom.window.document.querySelectorAll('[role="dialog"] button')];
    const first = buttons.find((one) => /Kept on/.test(one.textContent ?? "")) as HTMLElement;
    await act(async () => first.click());
  };
  await open();
  await press("Delete");
  assert.ok(kept());
  await press("Cancel");
  await open();
  await press("Delete");
  await press("Press again to delete");
  await new Promise((done) => setTimeout(done, 600));
  assert.ok(!kept());
});

test("a held key is one press, so it deletes no kept Home", async () => {
  const home = { id: "k1", at: 1, rows: { hidden: ["cw"] } };
  const kept = () => localStorage.getItem("harbor.settings.shared")!.includes('"k1"');
  const deleting = () => {
    const buttons = [...dom.window.document.querySelectorAll("button")];
    return buttons.find((one) => /^(Delete|Press again to delete)$/.test(one.textContent ?? ""))!;
  };
  // A pressed key clicks each time it repeats. Not every remote says that it is a repeat.
  const key = (type: "keydown" | "keyup", repeat = false) =>
    act(async () => {
      const Key = dom.window.KeyboardEvent;
      const event = new Key(type, { key: "Enter", repeat, bubbles: true, cancelable: true });
      deleting().dispatchEvent(event);
      if (type === "keydown") deleting().click();
    });
  for (const [where, page] of [
    ["TV", <BpCustomizeHome key="tv" onBack={() => {}} />],
    ["settings", <KeptHomesGroup key="settings" />],
  ] as const) {
    start();
    localStorage.setItem("harbor.settings.shared", JSON.stringify({ keptHomes: [home] }));
    await onTv(page);
    if (where === "TV") {
      await press("Kept Homes");
      const buttons = [...dom.window.document.querySelectorAll('[role="dialog"] button')];
      const first = buttons.find((one) => /Kept on/.test(one.textContent ?? "")) as HTMLElement;
      await act(async () => first.click());
    }
    await key("keydown");
    for (const repeat of [true, true, false, true]) await key("keydown", repeat);
    await new Promise((done) => setTimeout(done, 600));
    assert.ok(kept(), `${where}: held`);
    assert.equal(deleting().textContent, "Press again to delete");
    await key("keyup");
    await key("keydown");
    await new Promise((done) => setTimeout(done, 600));
    assert.ok(!kept(), `${where}: pressed again`);
  }
});

test("a controller, which never says that a button was let go, deletes on the second press", async () => {
  const home = { id: "k1", at: 1, rows: { hidden: ["cw"] } };
  start();
  localStorage.setItem("harbor.settings.shared", JSON.stringify({ keptHomes: [home] }));
  await onTv(
    <div data-harbor-context-layer="">
      <KeptHomesGroup />
    </div>,
  );
  const kept = () => localStorage.getItem("harbor.settings.shared")!.includes('"k1"');
  const buttons = [...dom.window.document.querySelectorAll("button")];
  buttons.find((one) => one.textContent === "Delete")!.focus();
  Object.assign(globalThis, { KeyboardEvent: dom.window.KeyboardEvent });
  await act(async () => dispatchTvNav("select"));
  assert.match(page(), /Press again to delete/);
  await act(async () => dispatchTvNav("select", true));
  await new Promise((done) => setTimeout(done, 600));
  assert.ok(kept());
  await act(async () => dispatchTvNav("select"));
  await new Promise((done) => setTimeout(done, 600));
  assert.ok(!kept());
});

const BEN = "p_bbbb_2";
const EVA = "p_cccc_3";
const KID = "p_dddd_4";
/** A file without the list of profiles, from people who aren't here. */
const fileOf = (people: { id: string; name?: string }[]) =>
  JSON.stringify({
    format: "harbor-backup",
    version: 1,
    app: "1.6.1",
    exportedAt: "2026-12-20T18:00:00Z",
    people,
    data: {
      "harbor.theme": "dark",
      ...Object.fromEntries(
        people.map(({ id }) => [
          `harbor.watchlist.v1.${id}`,
          `[{"id":"tt-${id}","name":"From ${id}"}]`,
        ]),
      ),
    },
  });
const everything = () =>
  JSON.stringify(
    Object.entries({ ...localStorage })
      .filter(([key]) => !/lastSelect/.test(key))
      .sort(),
  );
const ownList = (id = ANA) => localStorage.getItem(`harbor.watchlist.v1.${id}`) ?? "";
const buttonOf = (name: string) =>
  [...dom.window.document.querySelectorAll("button")].find((one) => one.textContent === name);
const asChild = (passwordHash: string | null) =>
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: KID,
      profiles: [
        { id: ANA, name: "Ana", isPrimary: true, passwordHash },
        { id: KID, name: "Kim", kid: { age: 7, curfewMinutes: null, parentPinHash: null } },
      ],
    }),
  );
/** The settings page or the television, with this file chosen. */
const SCREENS = {
  async computer() {
    await act(async () => root.render(<Page key={`whose-${Math.random()}`} />));
    await press("Restore");
  },
  async TV() {
    await onTv(<BpBackup onBack={() => {}} />);
    await sendFromPhone();
  },
};

const WHAT_HAPPENS = /Its settings take the place of yours, and its lists are added to yours\./;

for (const [screen, choose] of Object.entries(SCREENS)) {
  test(`the ${screen} says what happens to the settings before a restore (BUG 701)`, async () => {
    start();
    localStorage.setItem("harbor.theme", "light");
    for (const [id, name] of [
      [ANA, "Ana"],
      [BEN, "Ben"],
    ]) {
      file = fileOf([{ id, name }]);
      await choose();
      assert.match(page(), WHAT_HAPPENS);
      await press("Cancel");
    }
    file = JSON.stringify({
      ...JSON.parse(fileOf([{ id: BEN, name: "Ben" }])),
      data: { "harbor.theme": "dark", [`harbor.watchlist.v1.${BEN}`]: '[{"id":"tt9"}]' },
    });
    await choose();
    await press("Add");
    assert.equal(localStorage.getItem("harbor.theme"), "dark");
    assert.match(ownList(), /tt9/);
  });

  test(`the ${screen} asks before it adds what is somebody else's (BUG 631)`, async () => {
    start();
    file = fileOf([{ id: BEN, name: "Ben" }]);
    await choose();
    assert.match(page(), /This backup is from Ben\. Add it to Ana\?/);
    const before = everything();
    await press("Cancel");
    assert.doesNotMatch(page(), /Add it to Ana/);
    assert.equal(everything(), before);
    assert.equal(ownList(), "");
    await choose();
    reloads = 0;
    await press("Add");
    assert.equal(reloads, 1);
    assert.match(ownList(), new RegExp(`tt-${BEN}`));
  });

  test(`the ${screen} lets one of several people be chosen`, async () => {
    start();
    file = fileOf([
      { id: BEN, name: "Ben" },
      { id: EVA, name: "Eva" },
    ]);
    await choose();
    assert.match(page(), /This backup is from several people\./);
    const add = buttonOf("Add");
    assert.ok(!add || add.disabled);
    if (screen === "TV") {
      await press("Eva");
      assert.match(page(), /This backup is from Eva\. Add it to Ana\?/);
    } else {
      const eva = [...dom.window.document.querySelectorAll("label")].find(
        (one) => one.textContent === "Eva",
      )!;
      await act(async () => eva.querySelector("input")!.click());
    }
    assert.equal(ownList(), "");
    await press("Add");
    assert.match(ownList(), new RegExp(`tt-${EVA}`));
    assert.doesNotMatch(ownList(), new RegExp(BEN));
    assert.equal(ownList(BEN), "");
  });

  test(`the ${screen} says when a backup names nobody, and asks nothing for who is here`, async () => {
    start();
    file = JSON.stringify({
      ...JSON.parse(fileOf([])),
      data: { "harbor.watchlist.v1": '[{"id":"tt7"}]' },
    });
    await choose();
    assert.match(page(), /This backup doesn't say whose it is\. Add it to Ana\?/);
    await press("Cancel");
    file = fileOf([
      { id: ANA, name: "Ana" },
      { id: BEN, name: "Ben" },
    ]);
    await choose();
    assert.match(page(), /Restore this backup\?/);
    assert.doesNotMatch(page(), /Add it to/);
    await press("Cancel");
  });
}

test("a child can't say yes on the TV when a grown-up has a PIN", async () => {
  start();
  asChild("made-up-hash");
  file = fileOf([{ id: BEN, name: "Ben" }]);
  await SCREENS.TV();
  assert.match(page(), /A grown-up can add it from their own profile\./);
  assert.ok(!buttonOf("Add") && !buttonOf("Restore"));
  await press("Cancel");
  assert.equal(ownList(KID), "");

  start();
  asChild(null);
  await SCREENS.TV();
  assert.match(page(), /This backup is from Ben\. Add it to Kim\?/);
  await press("Add");
  assert.match(ownList(KID), new RegExp(`tt-${BEN}`));
});

test("only what the chosen person has is left of the file", () => {
  start();
  const given: ReturnType<typeof backup> = {
    ...backup(),
    people: [
      { id: BEN, isPrimary: true },
      { id: EVA, name: "Eva", isPrimary: false },
    ],
    who: [BEN, EVA],
    bgImages: { [BEN]: PICTURE, [EVA]: PICTURE },
    music: { [BEN]: "songs", [`second:${BEN}`]: "more", [EVA]: "her songs" },
    data: {
      "harbor.theme": "dark",
      "harbor.watchlist.v1": "[1]",
      [`harbor.watchlist.v1.${BEN}`]: "[2]",
      [`harbor.watchlist.v1.${EVA}`]: "[3]",
      [`harbor.trakt.session.v1.${BEN}`]: '{"made":"up"}',
      [`harbor.settings.${BEN}`]: "{}",
      [`harbor.settings.${EVA}`]: "{}",
    },
  };
  assert.deepEqual(strangersIn(given), [
    { id: BEN, name: null },
    { id: EVA, name: "Eva" },
  ]);
  const hers = backupOf(given, EVA);
  assert.deepEqual(Object.keys(hers.data).sort(), [
    `harbor.settings.${EVA}`,
    "harbor.theme",
    `harbor.watchlist.v1.${EVA}`,
  ]);
  assert.deepEqual(hers.bgImages, { [EVA]: PICTURE });
  assert.deepEqual(hers.music, { [EVA]: "her songs" });
  const his = backupOf(given, BEN);
  assert.equal(his.data["harbor.watchlist.v1"], "[1]");
  assert.deepEqual(Object.keys(his.music!).sort(), [BEN, `second:${BEN}`].sort());
  // Somebody who is here is known, and the list of profiles says it all.
  assert.equal(strangersIn({ ...given, people: [{ id: ANA }], who: [] }), null);
  const listed = { ...given.data, "harbor.profiles.v1": PEOPLE };
  assert.equal(strangersIn({ ...given, data: listed }), null);
});

const VOTED = JSON.stringify({ votes: { tt1: { vote: "up", ts: 1 } }, updatedAt: 1 });

test("the chosen person brings nothing they did not have themselves (BUG 631)", async () => {
  start();
  localStorage.setItem("harbor.taste.split-at.v1", "1000");
  // Eva was made after the lists stopped being everybody's, and has no books.
  const given: ReturnType<typeof backup> = {
    ...backup(),
    people: [
      { id: BEN, name: "Ben", isPrimary: true, createdAt: 1 },
      { id: EVA, name: "Eva", createdAt: 5000 },
    ],
    data: {
      "harbor.taste.split-at.v1": "1000",
      "harbor.feed-prefs.v2": VOTED,
      "harbor.ebook.favorites.v1": '[{"id":"his"}]',
      [`harbor.ebook.favorites.v1.${BEN}`]: '[{"id":"his"}]',
      [`harbor.watchlist.v1.${EVA}`]: '[{"id":"hers"}]',
    },
  };
  await applyBackup(backupOf(given, EVA));
  const here = JSON.stringify({ ...localStorage });
  const mine = (base: string) => localStorage.getItem(`${base}.${ANA}`) ?? "";
  assert.match(mine("harbor.watchlist.v1"), /hers/);
  assert.doesNotMatch(here, /\bhis\b/);
  assert.doesNotMatch(mine("harbor.feed-prefs.v2"), /tt1/);
  // Without a word about her the shared list was hers as well, and so it is for the first one.
  start();
  localStorage.setItem("harbor.taste.split-at.v1", "1000");
  await applyBackup(backupOf(given, BEN));
  assert.match(mine("harbor.ebook.favorites.v1"), /his/);
  assert.match(localStorage.getItem("harbor.feed-prefs.v2") ?? "", /tt1/);
});

test("a file with only sign-ins or songs of people who are here asks nothing (BUG 631)", () => {
  start();
  const given = { ...backup(), people: undefined, who: undefined };
  const signIn = (id: string) => ({ [`harbor.trakt.session.v1.${id}`]: '{"made":"up"}' });
  assert.equal(strangersIn({ ...given, data: { ...signIn(ANA), ...signIn(EVA) } }), null);
  assert.equal(strangersIn({ ...given, data: {}, music: { [ANA]: "songs", [EVA]: "more" } }), null);
  assert.equal(strangersIn({ ...given, data: {}, bgImages: { [ANA]: PICTURE } }), null);
  assert.equal(strangersIn({ ...given, data: { ...signIn(BEN), ...signIn(EVA) } })?.length, 2);
});

test("somebody known only by a sign-in or songs gets those, and no lists of others (BUG 678)", async () => {
  const signIn = `harbor.trakt.session.v1.${ANA}`;
  const lists = (...ids: string[]) =>
    Object.fromEntries(ids.map((id) => [`harbor.watchlist.v1.${id}`, `[{"id":"of-${id}"}]`]));
  for (const others of [[BEN], [BEN, EVA]]) {
    start();
    // As 1.6.0 writes them, without a word about the people.
    const given = { ...backup(), people: undefined, who: undefined };
    const data = { ...lists(...others), [signIn]: '{"made":"up"}' };
    assert.equal(strangersIn({ ...given, data }), null);
    assert.deepEqual(await applyBackup({ ...given, data }), ["lists"]);
    assert.equal(getSecret(signIn), '{"made":"up"}');
    assert.doesNotMatch(JSON.stringify({ ...localStorage }), /of-p_/);
    start();
    const songs = { ...given, data: lists(...others), music: { [ANA]: "songs" } };
    assert.ok((await applyBackup(songs)).includes("lists"));
    assert.doesNotMatch(JSON.stringify({ ...localStorage }), /of-p_/);
  }
});

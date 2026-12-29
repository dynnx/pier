import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import "./helpers/picker-dom.tsx";

// The people on a Nuvio account besides the first one all had the same songs (BUG 673). Everybody
// gets an own library; the one they had together stays, and a grown-up can give it to somebody.

// Nuvio gives no answer here, so its PINs are checked with what this device knows.
globalThis.fetch = async () => Promise.reject(new TypeError("offline"));

/** What is in the library files, by the name the app asks for. */
const disk = new Map<string | null, string>();
const asked: Array<string | null> = [];
const touched: string[] = [];
Object.assign(window, {
  __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    invoke: async (command: string, args: { profile?: string | null; library?: string } = {}) => {
      const profile = args.profile ?? null;
      if (command === "music_backup_read") return disk.get(profile) ?? null;
      if (command === "music_backup_restore") disk.set(profile, args.library ?? "");
      if (command.startsWith("music_") && !/_db_init$|_read$|_state$/.test(command))
        touched.push(command);
      if (command !== "music_db_init") return undefined;
      asked.push(profile);
      return { queue: [], recents: [], likedIds: [], likedTracks: [] };
    },
  },
});

const { ACCOUNT_PROVIDER_KEY } = await import("../src/lib/active-profile-id.ts");
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { writeCachedNuvioLibrary } = await import("../src/lib/nuvio/nuvio-library.ts");
const { deleteNuvioProfile, rememberNuvioPin } = await import("../src/lib/nuvio/nuvio-profiles.ts");
const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");
const player = await import("../src/lib/music/player.ts");

const NAMES = ["Ana", "Cleo", "Ben", "Kim"];
/** The account is opened by one of its people, as the app keeps it. */
function choose(slot: number, count = 4) {
  saveNuvioState({
    session: { user: { id: "acc" }, expires_at: 9_999_999_999, access_token: "x" },
    profiles: NAMES.slice(0, count).map((name, i) => ({
      id: `n${i}`,
      user_id: "acc",
      profile_index: i + 1,
      name,
    })),
    activeProfileIndex: slot,
    lastSyncedAt: 1,
  } as never);
}
/** Opens Music for each of them and says which library that was. */
async function libraries(...slots: number[]) {
  asked.length = 0;
  for (const slot of slots) {
    choose(slot);
    player.resetMusicForProfile(true);
    await player.initializeMusic();
  }
  return [...asked];
}
/** Somebody's titles were loaded on this device once. */
const wasUsedBy = (...slots: number[]) =>
  slots.forEach((slot) => writeCachedNuvioLibrary(slot, [], true, "acc"));

const reset = () => {
  localStorage.clear();
  disk.clear();
  touched.length = 0;
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "ana", profiles: [{ id: "ana", name: "Ana", isPrimary: true }] }),
  );
  localStorage.setItem(ACCOUNT_PROVIDER_KEY, "nuvio");
  disk.set(null, "first").set("ana", "together");
};
beforeEach(reset);

test("two people on a Nuvio account don't have the same music library", async () => {
  wasUsedBy(1, 2, 3);
  const [first, second, third] = await libraries(1, 2, 3);
  assert.equal(first, null, "the first one keeps what was always theirs");
  assert.notEqual(second, third);
  assert.ok(second !== null && third !== null);
});

const {
  hasSharedLibrary,
  mustHearOfShared,
  NUVIO_LIBRARIES_KEY,
  nuvioLibraries,
  openLibrary,
  swapNuvioLibraries,
} = await import("../src/lib/music/first-library.ts");

test("who was the only one besides the first keeps the library", async () => {
  wasUsedBy(1, 3);
  assert.deepEqual(await libraries(3, 1, 2), ["ana", null, "nuvio-2"]);
});

test("the library from before stays whole, and is not decided about again", async () => {
  wasUsedBy(2, 3);
  await libraries(2, 3);
  wasUsedBy(4);
  assert.deepEqual(await libraries(4, 3, 2), ["nuvio-4", "nuvio-3", "nuvio-2"]);
  assert.equal(disk.get("ana"), "together");
  // Nothing is copied, emptied or written back anywhere, so no other device can hear of it either.
  assert.deepEqual(touched, []);
  // An older version beside it goes by the name of the profile here, and that hasn't changed.
  assert.equal(nuvioLibraries().shared, "ana");
});

test("decided at the start, also while the account isn't open", async () => {
  wasUsedBy(2);
  localStorage.setItem(ACCOUNT_PROVIDER_KEY, "stremio");
  nuvioLibraries();
  localStorage.setItem(ACCOUNT_PROVIDER_KEY, "nuvio");
  wasUsedBy(3);
  assert.deepEqual(await libraries(2, 3), ["ana", "nuvio-3"]);
  const start = readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8");
  const decided = start.indexOf("if (!isAuxWindow && !isRemote) nuvioLibraries();");
  assert.ok(decided > start.indexOf("await finishRestore()"));
  assert.ok(decided < start.indexOf('createRoot(document.getElementById("root")!)'));
});

test("whoever comes in the place of somebody who is gone starts empty", async () => {
  wasUsedBy(2);
  assert.deepEqual(await libraries(2), ["ana"]);
  assert.ok(await deleteNuvioProfile(2));
  const [next] = await libraries(2);
  assert.ok(next && next !== "ana" && next !== "nuvio-2");
  assert.equal(disk.get("ana"), "together");
});

test("two people who change places take their songs along, and back again", async () => {
  wasUsedBy(2, 3);
  await libraries(2);
  swapNuvioLibraries(1, 3);
  assert.deepEqual(await libraries(1, 3, 2), ["nuvio-3", null, "nuvio-2"]);
  swapNuvioLibraries(1, 3);
  assert.deepEqual(await libraries(1, 3), [null, "nuvio-3"]);
});

const { applyBackup, backupKeyCount, buildBackup, parseBackup } =
  await import("../src/lib/backup.ts");

test("a backup brings everybody's own library back, and never what was decided here", async () => {
  wasUsedBy(2, 3);
  choose(2);
  nuvioLibraries();
  disk.set("nuvio-2", '{"liked":["cleo"]}').set("nuvio-3", '{"liked":["ben"]}');
  const file = JSON.stringify(await buildBackup());
  assert.ok(!file.includes(NUVIO_LIBRARIES_KEY));
  const read = parseBackup(file);
  assert.ok(read.ok);
  assert.ok(backupKeyCount(read.backup) > 4);
  assert.equal(read.backup.music?.["second:ana"], "together");
  disk.clear();
  localStorage.removeItem(NUVIO_LIBRARIES_KEY);
  await applyBackup(read.backup);
  assert.equal(disk.get("nuvio-2"), '{"liked":["cleo"]}');
  assert.equal(disk.get("nuvio-3"), '{"liked":["ben"]}');
  assert.equal(disk.get("ana"), "together");
  assert.equal(disk.get(null), "first");
});

/** What a backup of a device where these people used the library from before holds. */
async function backupUsedBy(...slots: number[]) {
  wasUsedBy(...slots);
  choose(slots[0]);
  nuvioLibraries();
  const read = parseBackup(JSON.stringify(await buildBackup()));
  assert.ok(read.ok);
  return read.backup;
}
/** Another device with a profile of its own, that was started once. */
function startedElsewhere() {
  localStorage.clear();
  disk.clear();
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "eva", profiles: [{ id: "eva", name: "Eva", isPrimary: true }] }),
  );
  nuvioLibraries();
}

test("a restore brings the songs from before back within reach on a device in use", async () => {
  // Only one besides the first had them, who goes on with them.
  let backup = await backupUsedBy(2);
  startedElsewhere();
  await applyBackup(backup);
  localStorage.setItem(ACCOUNT_PROVIDER_KEY, "nuvio");
  const [only] = await libraries(2);
  assert.equal(disk.get(only), "together");
  // Two did, who both hear of them.
  reset();
  backup = await backupUsedBy(2, 3);
  startedElsewhere();
  await applyBackup(backup);
  localStorage.setItem(ACCOUNT_PROVIDER_KEY, "nuvio");
  assert.deepEqual(await libraries(2, 3), ["nuvio-2", "nuvio-3"]);
  assert.ok(mustHearOfShared(2) && mustHearOfShared(3));
  assert.equal(disk.get(nuvioLibraries().shared), "together");
});

test("a restore leaves everybody who used Music here what they have", async () => {
  const backup = await backupUsedBy(2);
  startedElsewhere();
  localStorage.setItem(ACCOUNT_PROVIDER_KEY, "nuvio");
  wasUsedBy(2, 3);
  const before = await libraries(2, 3);
  await applyBackup(backup);
  localStorage.setItem(ACCOUNT_PROVIDER_KEY, "nuvio");
  assert.deepEqual(await libraries(2, 3), before);
  // The backup was the second one's, not the third one's.
  assert.ok(mustHearOfShared(2) && !mustHearOfShared(3));
  assert.equal(disk.get(nuvioLibraries().shared), "together");
});

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { MusicLibraryOwner, NuvioLibraryNote } =
  await import("../src/components/music/music-library-owner.tsx");
const { getConfirmActionState, resolveConfirmAction } =
  await import("../src/lib/confirm-action.ts");
const act = React.act;
const text = () => document.body.textContent ?? "";
const wait = () => new Promise((done) => setTimeout(done, 20));
const press = (name: string) =>
  act(async () => {
    const button = [...document.querySelectorAll("#root button")].find(
      (one) => one.textContent === name,
    );
    assert.ok(button, `there is ${name}`);
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await wait();
  });
const yes = () =>
  act(async () => {
    assert.ok(getConfirmActionState().open);
    resolveConfirmAction(true);
    await wait();
  });

let settingsOpened = 0;
async function page(slot: number, run: () => Promise<void>) {
  choose(slot);
  const root = createRoot(document.getElementById("root")!);
  await act(async () => {
    root.render(
      React.createElement(
        ProfilesProvider,
        null,
        React.createElement(NuvioLibraryNote, {
          active: true,
          onOpenSettings: () => void settingsOpened++,
        }),
        React.createElement(MusicLibraryOwner),
      ),
    );
    await wait();
  });
  try {
    await run();
  } finally {
    await act(async () => root.unmount());
  }
}

const NOTE = /now has its own music library\. Your earlier music is in Music > Audio settings\./;

test("who starts empty hears once where the songs are", async () => {
  wasUsedBy(2, 3);
  await page(2, async () => {
    assert.match(text(), NOTE);
    await press("Open settings");
    assert.equal(settingsOpened, 1);
    assert.doesNotMatch(text(), NOTE);
  });
  await page(2, async () => assert.doesNotMatch(text(), NOTE));
  await page(3, async () => assert.match(text(), NOTE));
  // The first one never had it, and the fourth was never here.
  await page(1, async () => assert.doesNotMatch(text(), NOTE));
  await page(4, async () => assert.doesNotMatch(text(), NOTE));
});

test("a child hears it without a button, and can't take the library", async () => {
  wasUsedBy(2, 4);
  localStorage.setItem(nuvioKidKey(4), JSON.stringify({ age: 9 }));
  await page(4, async () => {
    assert.match(text(), /Ask a grown-up for your earlier music/);
    assert.equal(document.querySelectorAll("#root button").length, 0);
    assert.doesNotMatch(text(), /Shared music library/);
  });
});

test("without songs in it nobody hears of a library from before", async () => {
  wasUsedBy(2, 3);
  disk.delete("ana");
  await page(2, async () => assert.doesNotMatch(text(), /music library/));
});

test("a grown-up gives somebody the library from before, and their own one again", async () => {
  wasUsedBy(2, 3);
  await page(2, async () => {
    assert.match(text(), /Shared music library/);
    asked.length = 0;
    await press("Change");
    await press("Cleo");
    await yes();
    assert.deepEqual(asked, ["ana"]);
    await press("Change");
    await press("Cleo");
    await yes();
    assert.deepEqual(asked, ["ana", "nuvio-2"]);
    await press("Change");
    await press("Ben");
    await yes();
    assert.ok(hasSharedLibrary(3));
    assert.equal(openLibrary(), "nuvio-2");
  });
});

test("only with the PIN of who asks, and of who gets it", async () => {
  wasUsedBy(2, 3);
  choose(2);
  const locked = JSON.parse(localStorage.getItem("harbor.nuvio.state.v1")!);
  for (const one of locked.profiles) one.pin_enabled = one.profile_index < 4;
  await page(2, async () => {
    await act(async () => saveNuvioState(locked));
    await rememberNuvioPin(2, "2222");
    await rememberNuvioPin(3, "3333");
    const type = (pin: string) =>
      act(async () => {
        const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
        Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype as object,
          "value",
        )!.set!.call(input, pin);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((done) => setTimeout(done, 900));
      });
    await press("Change");
    await press("Ben");
    await yes();
    assert.match(text(), /Enter Cleo's PIN/);
    await type("2222");
    assert.ok(!hasSharedLibrary(3));
    assert.match(text(), /Enter Ben's PIN/);
    await type("3333");
    assert.ok(hasSharedLibrary(3));
  });
});

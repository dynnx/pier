import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import "./helpers/picker-dom.tsx";

// `music.db` has no name in it: it was the main profile's. After a restore or a sync that brought
// another main profile, that one opened it, and somebody else's liked songs were theirs (BUG 642).
const asked: Array<string | null> = [];
Object.assign(window, {
  __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    invoke: async (command: string, args?: { profile?: string | null }) => {
      if (command !== "music_db_init") return undefined;
      asked.push(args?.profile ?? null);
      return { queue: [], recents: [], likedIds: [], likedTracks: [] };
    },
  },
});
const open = (activeId: string, main: string, ...ids: string[]) =>
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId, profiles: ids.map((id) => ({ id, isPrimary: id === main })) }),
  );

const player = await import("../src/lib/music/player.ts");

test("the songs stay with the same person when somebody else becomes the main one", async () => {
  open("cleo", "cleo", "cleo");
  await player.initializeMusic();
  for (const who of ["ana", "cleo"]) {
    open(who, "ana", "ana", "cleo");
    player.resetMusicForProfile();
    await player.initializeMusic();
  }
  assert.deepEqual(asked, [null, "ana", null]);
});

const { FIRST_LIBRARY_KEY, firstLibraryOwner } = await import("../src/lib/music/first-library.ts");
/** Which library each of them gets, one after the other. */
async function libraries(main: string, ...who: string[]) {
  // Somebody else first, or whose Music is open already is not asked for again.
  for (const one of ["ben", ...who]) {
    open(one, main, "ana", "cleo", "ben");
    player.resetMusicForProfile();
    await player.initializeMusic();
    if (one === "ben") asked.length = 0;
  }
  return [...asked];
}

test("the main profile goes to somebody else and back again", async () => {
  localStorage.removeItem(FIRST_LIBRARY_KEY);
  assert.deepEqual(await libraries("cleo", "cleo", "ana"), [null, "ana"]);
  assert.deepEqual(await libraries("ana", "ana", "cleo"), ["ana", null]);
  assert.deepEqual(await libraries("cleo", "ana", "cleo"), ["ana", null]);
  assert.deepEqual(await libraries("ana", "cleo", "ana"), [null, "ana"]);
});

test("where the songs changed hands before the update, everybody keeps what they had last", async () => {
  // Ana became the main one under 1.6.0, and has added songs since. Nobody can tell them apart.
  localStorage.removeItem(FIRST_LIBRARY_KEY);
  assert.deepEqual(await libraries("ana", "ana", "cleo"), [null, "cleo"]);
  assert.deepEqual(await libraries("cleo", "cleo", "ana"), ["cleo", null]);
});

test("it is known from the start of Pier, also when Music is off", async () => {
  localStorage.removeItem(FIRST_LIBRARY_KEY);
  open("cleo", "cleo", "ana", "cleo");
  assert.equal(firstLibraryOwner(), "cleo");
  assert.deepEqual(await libraries("ana", "ana", "cleo"), ["ana", null]);

  const start = readFileSync(new URL("../src/main.tsx", import.meta.url), "utf8");
  const noted = start.indexOf("if (!isAuxWindow && !isRemote) firstLibraryOwner();");
  assert.ok(noted > start.indexOf("await finishRestore()"));
  assert.ok(noted < start.indexOf('createRoot(document.getElementById("root")!)'));
});

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { ProfilesProvider, useProfiles } = await import("../src/lib/profiles.tsx");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
let now: ReturnType<typeof useProfiles>;
const Page = () => ((now = useProfiles()), null);

/** The app as it was opened for the first time, with Music off: Cleo, and Ana who came later. */
async function handedOver(change: (cleo: string, ana: string) => Promise<void>) {
  localStorage.clear();
  const root = createRoot(document.getElementById("root")!);
  await React.act(async () =>
    root.render(React.createElement(ProfilesProvider, null, React.createElement(Page))),
  );
  try {
    let ana = "";
    await React.act(async () => {
      ana = now.createProfile({ name: "Ana", color: "#7dd3fc" }).id;
    });
    const cleo = now.profiles.find((one) => one.id !== ana)!.id;
    await change(cleo, ana);
    assert.equal(now.profiles.find((one) => one.isPrimary)?.id, ana);
    await React.act(async () => void now.selectProfile(ana));
    asked.length = 0;
    player.resetMusicForProfile();
    await player.initializeMusic();
    // Ana has her own, and Cleo's songs are still said to be Cleo's.
    assert.deepEqual(asked, [ana]);
    assert.equal(firstLibraryOwner(), cleo);
  } finally {
    await React.act(async () => root.unmount());
  }
}

test("handing over the main profile with Music off gives nobody else's songs", () =>
  handedOver((_, ana) => React.act(async () => now.setPrimary(ana))));

test("nor does deleting who was the main one after that", () =>
  handedOver(async (cleo, ana) => {
    await React.act(async () => now.setPrimary(ana));
    await React.act(async () => now.deleteProfile(cleo));
    assert.equal(now.profiles.length, 1);
  }));

for (const [what, gone] of [
  ["another main one", false],
  ["another main one and without the first", true],
] as const)
  test(`nor does a sync with ${what}`, () =>
    handedOver((cleo, ana) =>
      React.act(async () => {
        const people = readLocalRoster()
          .filter((one) => !gone || one.id !== cleo)
          .map((one) => ({ ...one, isPrimary: one.id === ana }));
        assert.ok(applyRoster({ replaceWith: people, dropLocalIds: gone ? [cleo] : [] } as never));
      }),
    ));

test("nor does a backup with another main one", async () => {
  const { applyBackup, parseBackup } = await import("../src/lib/backup.ts");
  localStorage.clear();
  open("cleo", "cleo", "ana", "cleo");
  const read = parseBackup(
    JSON.stringify({
      format: "harbor-backup",
      version: 1,
      app: "1.6.1",
      exportedAt: "2026-12-20T18:00:00Z",
      data: {
        "harbor.profiles.v1": JSON.stringify({
          activeId: "ana",
          profiles: [{ id: "ana", name: "Ana", isPrimary: true }],
        }),
        [FIRST_LIBRARY_KEY]: JSON.stringify({ profile: "ana" }),
      },
    }),
  );
  assert.ok(read.ok);
  await applyBackup(read.backup);
  assert.equal(firstLibraryOwner(), "cleo");
  assert.deepEqual(await libraries("ana", "ana", "cleo"), ["ana", null]);
});

const { libraryName, swapLibraries } = await import("../src/lib/music/first-library.ts");
/** 1.6.0 gave Cleo's songs to Ana, the new main one, and Cleo an empty library. */
function mixedUp() {
  localStorage.clear();
  open("ana", "ana", "ana", "cleo", "ben");
  assert.equal(firstLibraryOwner(), "ana");
}

test("a library given to somebody else is theirs, and they give theirs for it", async () => {
  mixedUp();
  assert.deepEqual(await libraries("ana", "ana", "cleo"), [null, "cleo"]);
  assert.ok(swapLibraries("ana", "cleo"));
  assert.equal(firstLibraryOwner(), "cleo");
  assert.deepEqual(await libraries("ana", "ana", "cleo"), ["cleo", null]);
  // Whoever is the main one, and Ben's stays Ben's.
  assert.deepEqual(await libraries("cleo", "ana", "cleo"), ["cleo", null]);
  assert.deepEqual(await libraries("ben", "ana", "cleo"), ["cleo", null]);
  assert.equal(libraryName("ben"), "ben");
  // On to Ben, and all the way back.
  assert.ok(swapLibraries("cleo", "ben"));
  assert.deepEqual(await libraries("ana", "ana", "cleo", "ana"), ["cleo", "ben", "cleo"]);
  assert.equal(firstLibraryOwner(), "ben");
  assert.ok(swapLibraries("ben", "cleo"));
  assert.ok(swapLibraries("cleo", "ana"));
  assert.deepEqual(await libraries("ana", "ana", "cleo"), [null, "cleo"]);
});

test("two people without the first library can swap theirs as well", async () => {
  mixedUp();
  assert.ok(swapLibraries("cleo", "ben"));
  assert.equal(firstLibraryOwner(), "ana");
  assert.deepEqual(await libraries("ana", "cleo", "ana"), ["ben", null]);
});

const { activeProfileId } = await import("../src/lib/active-profile-id.ts");
const { MusicLibraryOwner } = await import("../src/components/music/music-library-owner.tsx");
const { getConfirmActionState, resolveConfirmAction } =
  await import("../src/lib/confirm-action.ts");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { applyBackup, parseBackup } = await import("../src/lib/backup.ts");
const act = React.act;
const line = () => document.getElementById("root")!.textContent ?? "";
const press = (name: string) =>
  act(async () => {
    const button = [...document.querySelectorAll("#root button")].find(
      (one) => one.textContent === name,
    );
    assert.ok(button, `there is ${name}`);
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
const answer = (yes: boolean) =>
  act(async () => {
    assert.ok(getConfirmActionState().open);
    resolveConfirmAction(yes);
    await new Promise((done) => setTimeout(done, 20));
  });
const field = () => document.querySelector<HTMLInputElement>('[role="dialog"] input');
const type = (pin: string) =>
  act(async () => {
    const input = field()!;
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype as object,
      "value",
    )!.set!.call(input, pin);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((done) => setTimeout(done, 600));
  });

/** The Music settings of the open profile, for Ana with the songs, Cleo and a child. */
async function settings(run: () => Promise<void>, pins: { ana?: string; cleo?: string } = {}) {
  localStorage.clear();
  const { ana, cleo } = pins;
  const people = [
    {
      id: "ana",
      name: "Ana",
      isPrimary: true,
      passwordHash: ana && (await hashProfilePassword(ana)),
    },
    { id: "cleo", name: "Cleo", passwordHash: cleo && (await hashProfilePassword(cleo)) },
    { id: "kim", name: "Kim", kid: { age: 9, curfewMinutes: null, parentPinHash: null } },
  ];
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: "ana",
      profiles: people.map((one, i) => ({ color: "#7dd3fc", createdAt: i + 1, ...one })),
    }),
  );
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      React.createElement(
        ProfilesProvider,
        null,
        React.createElement(Page),
        React.createElement(MusicLibraryOwner),
      ),
    ),
  );
  try {
    await act(async () => void now.selectProfile("ana"));
    await run();
  } finally {
    await act(async () => root.unmount());
  }
}

test("a grown-up gives the library away in the Music settings", () =>
  settings(async () => {
    player.resetMusicForProfile();
    await player.initializeMusic();
    assert.match(line(), /This music library belongs to Ana/);
    await press("Change");
    await press("Cleo");
    await answer(false);
    assert.equal(firstLibraryOwner(), "ana");
    asked.length = 0;
    await press("Cleo");
    await answer(true);
    assert.equal(firstLibraryOwner(), "cleo");
    // Ana sees the other library at once.
    assert.deepEqual(asked, ["cleo"]);
  }));

test("only with the PIN of who has it, and of who gives another one for it", () =>
  settings(
    async () => {
      await press("Change");
      await press("Cleo");
      await answer(true);
      assert.match(document.body.textContent ?? "", /Enter Ana's PIN/);
      await type("9999");
      assert.equal(firstLibraryOwner(), "ana");
      await type("1111");
      assert.equal(firstLibraryOwner(), "ana");
      assert.match(document.body.textContent ?? "", /Enter Cleo's PIN/);
      await type("1111");
      assert.equal(firstLibraryOwner(), "ana");
      await type("2222");
      assert.equal(firstLibraryOwner(), "cleo");
      assert.equal(field(), null);
    },
    { ana: "1111", cleo: "2222" },
  ));

test("a child has no such line", () =>
  settings(async () => {
    await act(async () => void now.selectProfile("kim"));
    assert.equal(activeProfileId(), "kim");
    assert.doesNotMatch(line(), /music library/);
  }));

test("a library given away stays so through a sync, handing over and a backup", () =>
  settings(async () => {
    assert.ok(swapLibraries("ana", "cleo"));
    await act(async () => now.setPrimary("cleo"));
    await act(async () => {
      const people = readLocalRoster().map((one) => ({ ...one, isPrimary: one.id === "ana" }));
      assert.ok(applyRoster({ replaceWith: people, dropLocalIds: [] } as never));
    });
    const read = parseBackup(
      JSON.stringify({
        format: "harbor-backup",
        version: 1,
        app: "1.6.1",
        exportedAt: "2026-12-20T18:00:00Z",
        data: {
          "harbor.profiles.v1": localStorage.getItem("harbor.profiles.v1"),
          [FIRST_LIBRARY_KEY]: JSON.stringify({ profile: "ana" }),
        },
      }),
    );
    assert.ok(read.ok);
    await applyBackup(read.backup);
    assert.equal(firstLibraryOwner(), "cleo");
    // A start of Pier asks the storage, nothing else.
    for (const [who, library] of [
      ["cleo", null],
      ["ana", "cleo"],
    ] as const) {
      const state = JSON.parse(localStorage.getItem("harbor.profiles.v1")!);
      localStorage.setItem("harbor.profiles.v1", JSON.stringify({ ...state, activeId: who }));
      asked.length = 0;
      player.resetMusicForProfile(true);
      await player.initializeMusic();
      assert.deepEqual(asked, [library]);
    }
  }));

test("nothing changes when it can't be kept", () =>
  settings(async () => {
    firstLibraryOwner();
    const store = Object.getPrototypeOf(localStorage) as Storage;
    const { setItem } = store;
    store.setItem = () => {
      throw new Error("full");
    };
    try {
      await press("Change");
      await press("Cleo");
      await answer(true);
    } finally {
      store.setItem = setItem;
    }
    assert.match(line(), /could not be saved/);
    assert.equal(firstLibraryOwner(), "ana");
  }));

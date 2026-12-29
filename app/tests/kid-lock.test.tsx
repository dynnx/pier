import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { ProfilesProvider, useProfiles } = await import("../src/lib/profiles.tsx");
const { setActiveNuvioProfile } = await import("../src/lib/nuvio/nuvio-profiles.ts");
const { loadNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
const { deleteNuvioProfile, pullNuvioProfiles } =
  await import("../src/lib/nuvio/nuvio-profiles.ts");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");

const PARENT = "2468";
const parentPinHash = await hashProfilePassword(PARENT);
const act = React.act;

type Profiles = ReturnType<typeof useProfiles>;
let now: Profiles;
function Page() {
  now = useProfiles();
  return null;
}

/** Opens Pier on what the storage holds, as a start does. */
async function start() {
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      <ProfilesProvider>
        <Page />
      </ProfilesProvider>,
    ),
  );
  return () => act(async () => root.unmount());
}

const field = () => document.querySelector<HTMLInputElement>('[role="dialog"] input');

async function type(pin: string) {
  const input = field();
  assert.ok(input, "the parent PIN is asked for");
  const set = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype as object,
    "value",
  )!.set!;
  await act(async () => {
    set.call(input, pin);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((done) => setTimeout(done, 20));
  });
}

/** The window that only says a grown-up has to do it: no number is taken there. */
const note = () => {
  const text = document.querySelector('[role="dialog"]')?.textContent ?? "";
  if (!text.includes("Only a grown-up can set it: open the profile “Alex”")) return false;
  assert.equal(field(), null);
  assert.ok(!/[0-9]/.test(text), "no number pad");
  return true;
};
const press = (text: string) =>
  act(async () =>
    [...document.querySelectorAll("button")].find((one) => one.textContent === text)!.click(),
  );
const escape = () =>
  act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));

const settings = (value: object) =>
  localStorage.setItem("harbor.settings.shared", JSON.stringify(value));

function stremio(kid: object | null, more: object = {}) {
  localStorage.clear();
  const base = { avatar: null, color: "#7dd3fc", shareStremioWith: null, passwordHash: null };
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      profiles: [
        { ...base, id: "adult", name: "Alex", isPrimary: true, kid: null, createdAt: 1 },
        { ...base, id: "kid", name: "Sam", isPrimary: false, kid, createdAt: 2 },
      ],
      activeId: "kid",
    }),
  );
  settings(more);
}

function nuvio(locked: boolean, more: object = {}) {
  localStorage.clear();
  localStorage.setItem("harbor.account-provider", "nuvio");
  localStorage.setItem(
    "harbor.nuvio.state.v1",
    JSON.stringify({
      session: null,
      profiles: [
        { profile_index: 1, name: "Alex" },
        { profile_index: 2, name: "Sam", is_kids: true },
      ],
      activeProfileIndex: 2,
    }),
  );
  localStorage.setItem(
    "harbor.nuvio.kid.2",
    JSON.stringify({ age: 7, curfewMinutes: null, parentPinHash: locked ? parentPinHash : null }),
  );
  settings(more);
}

const KID = { age: 7, curfewMinutes: null, parentPinHash };

// First in this file: "Who's watching" is asked once per run of Pier, and one file is one run.
for (const promptInterval of ["launch", "never"] as const) {
  test(`starting Pier again stays with the locked kid, whatever the default profile (${promptInterval})`, async () => {
    const picker = promptInterval === "launch";
    stremio(KID, { profilePromptInterval: promptInterval, defaultProfileId: "adult" });
    let close = await start();
    assert.equal(now.activeId, "kid");
    const asked = now.pickerOpen;
    await close();
    nuvio(true, { profilePromptInterval: promptInterval, nuvioDefaultProfileId: "1" });
    close = await start();
    assert.equal(now.activeId, "nuvio-2");
    assert.equal(asked || now.pickerOpen, picker);
    await close();
  });
}

test("whoever asks, a kid's profile gives way only after the parent PIN", async () => {
  stremio(KID);
  const close = await start();
  try {
    let went: boolean | undefined;
    await act(async () => void (went = now.selectProfile("adult")));
    assert.equal(went, false);
    assert.equal(now.activeId, "kid");
    await type("1111");
    assert.equal(now.activeId, "kid");
    await type(PARENT);
    assert.equal(now.activeId, "adult");
    assert.equal(field(), null);
  } finally {
    await close();
  }
});

test("the same for a kid's Nuvio profile, from inside the app too", async () => {
  nuvio(true);
  const close = await start();
  try {
    await act(async () => void now.selectProfile("nuvio-1"));
    assert.equal(now.activeId, "nuvio-2");
    assert.ok(field());
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    assert.equal(field(), null, "a kid can go on in their own profile");
    await act(async () => assert.equal(setActiveNuvioProfile(1, { unlocked: true }), false));
    assert.equal(loadNuvioState().activeProfileIndex, 2);
    await type(PARENT);
    assert.equal(now.activeId, "nuvio-1");
  } finally {
    await close();
  }
});

test("a new profile made from a kid's one does not open without the parent PIN", async () => {
  stremio(KID);
  const close = await start();
  try {
    let id = "";
    await act(async () => {
      id = now.createProfile({ name: "New", avatar: null, color: "#fff" } as never).id;
    });
    await act(async () => void now.selectProfile(id, { unlocked: true }));
    assert.equal(now.activeId, "kid");
  } finally {
    await close();
  }
});

test("a kid's profile without a parent PIN is left freely, and a grown-up's too", async () => {
  stremio({ ...KID, parentPinHash: null });
  const close = await start();
  try {
    await act(async () => void now.selectProfile("adult"));
    assert.equal(now.activeId, "adult");
    await act(async () => void now.selectProfile("kid"));
    assert.equal(now.activeId, "kid");
  } finally {
    await close();
  }
});

test("without a parent PIN the default profile opens as before", async () => {
  stremio({ ...KID, parentPinHash: null }, { defaultProfileId: "adult" });
  let close = await start();
  assert.equal(now.activeId, "adult");
  await close();
  nuvio(false, { profilePromptInterval: "launch", nuvioDefaultProfileId: "1" });
  close = await start();
  assert.equal(now.activeId, "nuvio-1");
  await close();
});

/** Pier with "Who's watching" never asked, so nothing but the deletion can bring it up. */
const NEVER = { profilePromptInterval: "never" };

/** The kid's profile was deleted on another device, and the news arrives here. */
const deletedElsewhere = () =>
  applyRoster({
    replaceWith: readLocalRoster().filter((p) => p.id !== "kid"),
    dropLocalIds: ["kid"],
    syncIdByLocalId: {},
  });

function lockAdult() {
  const state = JSON.parse(localStorage.getItem("harbor.profiles.v1")!);
  state.profiles[0].passwordHash = parentPinHash;
  localStorage.setItem("harbor.profiles.v1", JSON.stringify(state));
}

test("when the open kid's profile is deleted elsewhere, the list comes up and a PIN is asked for", async () => {
  stremio(KID, NEVER);
  lockAdult();
  const close = await start();
  try {
    // The grown-up's PIN was typed earlier in this run.
    await act(async () => void now.selectProfile("adult", { parent: true, unlocked: true }));
    await act(async () => void now.selectProfile("kid"));
    assert.equal(now.pickerOpen, false);
    await act(async () => void deletedElsewhere());
    assert.equal(now.pickerOpen, true);
    assert.equal(now.pickerView.kind, "list");
    await act(async () => now.closePicker());
    assert.equal(now.pickerOpen, true, "the list can't be closed onto a locked profile");
    await act(async () => assert.equal(now.selectProfile("adult"), false));
    await act(async () => void now.selectProfile("adult", { unlocked: true }));
    assert.equal(now.pickerOpen, false);
  } finally {
    await close();
  }
});

test("a deleted profile that held nothing back gives way without a question", async () => {
  stremio(null, NEVER);
  const close = await start();
  try {
    await act(async () => void deletedElsewhere());
    assert.equal(now.activeId, "adult");
    assert.equal(now.pickerOpen, false);
  } finally {
    await close();
  }
});

for (const where of ["here", "elsewhere"] as const)
  test(`the same for a kid's Nuvio profile deleted ${where}`, async (t) => {
    nuvio(true, NEVER);
    const state = JSON.parse(localStorage.getItem("harbor.nuvio.state.v1")!);
    state.profiles[0].pin_enabled = true;
    if (where === "elsewhere")
      state.session = { access_token: "t", refresh_token: "", expires_at: 9e9, user: { id: "u" } };
    localStorage.setItem("harbor.nuvio.state.v1", JSON.stringify(state));
    t.mock.method(globalThis, "fetch", async () => Response.json([state.profiles[0]]));
    const close = await start();
    try {
      assert.equal(now.pickerOpen, false);
      await act(() => (where === "here" ? deleteNuvioProfile(2) : pullNuvioProfiles()));
      assert.equal(now.activeId, "nuvio-1");
      assert.equal(now.pickerOpen, true);
      await act(async () => now.closePicker());
      assert.equal(now.pickerOpen, true);
      assert.equal(
        localStorage.getItem("harbor.nuvio.kid.2"),
        null,
        "the next profile in the slot is not locked",
      );
    } finally {
      await close();
    }
  });

/** Robin's profile as GitHub sync brings it to a device that never had it: with an age, no PIN. */
const arrives = (kid: object | null = { age: 6, curfewMinutes: null, parentPinHash: null }) =>
  applyRoster({
    replaceWith: [
      ...readLocalRoster().filter((p) => p.name !== "Robin"),
      {
        ...readLocalRoster()[0],
        id: "robin",
        name: "Robin",
        isPrimary: false,
        passwordHash: null,
        kid: kid as never,
      },
    ],
    dropLocalIds: [],
    syncIdByLocalId: {},
  });
const robin = () => now.profiles.find((p) => p.id === "robin")!;

test("a kid's profile from another device waits until a grown-up sets its PIN, and then asks for it", async () => {
  stremio(null, NEVER);
  let close = await start();
  try {
    await act(async () => void now.selectProfile("adult"));
    await act(async () => void arrives());
    assert.equal(field(), null, "nothing is asked while a grown-up's profile is open");
    await act(async () => void now.selectProfile("robin"));
    assert.ok(note(), "the PIN comes first");
    // Neither a new age, from here or from there, nor a restart ends the wait.
    await act(async () => void arrives({ age: 9, curfewMinutes: null, parentPinHash: null }));
    await act(async () => now.updateProfile("robin", { kid: { ...KID, parentPinHash: null } }));
    await close();
    close = await start();
    assert.ok(note());
    // Out of the window is the list, not the profile.
    await escape();
    assert.equal(note(), false);
    assert.equal(now.pickerOpen, true);
    await act(async () => void now.selectProfile("robin"));
    await press("Choose a profile");
    assert.equal(now.pickerOpen, true);
    await act(async () => void now.selectProfile("adult"));
    assert.equal(now.activeId, "adult");
    await act(async () => now.updateProfile("robin", { kid: KID }));
    await act(async () => void now.selectProfile("robin"));
    assert.equal(note(), false);
    assert.deepEqual(robin().kid, { ...KID, parentPinHash });
    await act(async () => assert.equal(now.selectProfile("adult"), false));
    assert.ok(field());
    await act(async () => void arrives({ age: 9, curfewMinutes: null, parentPinHash: null }));
    assert.equal(robin().kid?.parentPinHash, parentPinHash);
  } finally {
    await close();
  }
});

test("an open kid's profile that waits for its PIN gives way to a grown-up's only", async () => {
  stremio(KID, NEVER);
  let close = await start();
  try {
    const kid = { age: 6, curfewMinutes: null, parentPinHash: null };
    await act(async () => void now.selectProfile("adult", { parent: true }));
    await act(async () => void arrives({ ...kid, pinNeeded: false }));
    await act(async () => void now.selectProfile("robin"));
    await act(async () => void arrives({ ...kid, pinWanted: true }));
    assert.equal(note(), false, "whoever is watching goes on");
    // Another child's profile, however it is asked for, and also after a restart.
    for (const opts of [undefined, { unlocked: true }]) {
      await act(async () => assert.equal(now.selectProfile("kid", opts), false));
      assert.ok(note());
      await escape();
      assert.equal(note(), false);
      assert.equal(now.activeId, "robin");
      await close();
      close = await start();
      assert.equal(now.activeId, "robin");
    }
    await act(async () => void now.selectProfile("kid"));
    await press("Choose a profile");
    assert.equal(now.pickerOpen, true);
    assert.equal(now.activeId, "robin");
    await act(async () => void now.selectProfile("adult"));
    assert.equal(now.activeId, "adult", "a grown-up without a PIN is let in at once");
    await act(async () => now.updateProfile("robin", { kid: { ...kid, parentPinHash } }));
    // The other devices still wait or still have one; here the chosen PIN is enough.
    await act(async () => void arrives({ ...kid, pinWanted: true }));
    await act(async () => void now.selectProfile("robin"));
    assert.equal(note(), false);
    await act(async () => void now.selectProfile("adult"));
    await type(PARENT);
    assert.equal(now.activeId, "adult");
  } finally {
    await close();
  }
});

test("a grown-up's own PIN is asked for on the way out of a waiting kid's profile", async () => {
  stremio({ ...KID, parentPinHash: null, pinWanted: true }, NEVER);
  lockAdult();
  const close = await start();
  try {
    await act(async () => assert.equal(now.selectProfile("adult"), false));
    assert.equal(note(), false, "the list asks for that PIN");
    assert.equal(now.activeId, "kid");
    await act(async () => void now.selectProfile("adult", { unlocked: true }));
    assert.equal(now.activeId, "adult");
  } finally {
    await close();
  }
});

test("news from another device while the window is open", async () => {
  stremio({ ...KID, parentPinHash: null, pinWanted: true }, NEVER);
  const close = await start();
  try {
    await act(async () => void arrives());
    await act(async () => void now.selectProfile("robin"));
    assert.ok(note());
    // A second grown-up, who is let in, and a new name for the main profile.
    await act(
      async () =>
        void applyRoster({
          replaceWith: [
            ...readLocalRoster(),
            { ...readLocalRoster()[0], id: "kim", name: "Kim", isPrimary: false },
          ],
          dropLocalIds: [],
          syncIdByLocalId: {},
        }),
    );
    assert.ok(note(), "it still stands");
    await act(async () => void now.selectProfile("kim"));
    assert.equal(now.activeId, "kim");
    await act(async () => void now.selectProfile("kid"));
    await act(async () => void now.selectProfile("robin"));
    assert.ok(note());
    // Here a grown-up sets it over the paired phone, or another window of Pier does.
    await act(async () => now.updateProfile("kid", { kid: KID }));
    assert.equal(note(), false);
    assert.equal(now.activeId, "kid", "nobody is moved");
  } finally {
    await close();
  }
});

test("a kid's profile made here without a parent PIN still needs none after a sync", async () => {
  stremio({ ...KID, parentPinHash: null }, NEVER);
  const close = await start();
  try {
    await act(
      async () =>
        void applyRoster({
          replaceWith: readLocalRoster(),
          dropLocalIds: [],
          syncIdByLocalId: {},
        }),
    );
    assert.equal(now.activeId, "kid");
    assert.equal(field(), null);
  } finally {
    await close();
  }
});

test("a kid's profile that says it has no parent PIN opens as before", async () => {
  stremio(null, NEVER);
  const close = await start();
  try {
    await act(async () => void now.selectProfile("adult"));
    await act(
      async () =>
        void arrives({ age: 6, curfewMinutes: null, parentPinHash: null, pinNeeded: false }),
    );
    await act(async () => void now.selectProfile("robin"));
    assert.equal(field(), null);
    assert.equal(now.activeId, "robin");
    // The news that a grown-up set one on another device.
    await act(async () => void now.selectProfile("adult"));
    await act(
      async () =>
        void arrives({ age: 6, curfewMinutes: null, parentPinHash: null, pinNeeded: true }),
    );
    await act(async () => void now.selectProfile("robin"));
    assert.ok(note());
  } finally {
    await close();
  }
});

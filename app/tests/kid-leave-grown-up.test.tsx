// BUG 594: a child whose profile has no parent PIN gets to another profile only with a grown-up's PIN.
import assert from "node:assert/strict";
import test from "node:test";
import { act, again, button, click, fill, now, start } from "./helpers/profile-editor.tsx";

globalThis.fetch = window.fetch = async () => Response.json({ error: "not here" }, { status: 404 });
const { createRoot } = await import("react-dom/client");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { SHARED_KEY } = await import("../src/lib/settings/profile-store.ts");
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { clearNuvioSessionUnlocks, rememberNuvioPin, setActiveNuvioProfile } =
  await import("../src/lib/nuvio/nuvio-profiles.ts");
const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");
const { settleKeptPins } = await import("../src/lib/kept-pin.ts");
const { pinWait } = await import("../src/lib/pin-tries.ts");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { BpWhoIsWatching } = await import("../src/views/big-picture/bp-who-is-watching.tsx");

type Pins = { kim?: string; own?: string };
type Roster = ReturnType<typeof readLocalRoster>;
type Home = "Pier" | "Nuvio";
const KIM = "1357";
const OWN = "1111";
const KID = { age: 7, curfewMinutes: null, parentPinHash: null };
const hash = (pin?: string) => (pin ? hashProfilePassword(pin) : null);

/** Alex (the main profile) and Kim are grown-ups. Robin, whose profile is open, and Sky are children. */
const homes = {
  async Pier(pins: Pins, settings: object = {}, robin: object = {}) {
    return start(
      [
        { id: "alex", name: "Alex" },
        { id: "kim", name: "Kim", passwordHash: await hash(pins.kim) },
        {
          id: "robin",
          name: "Robin",
          passwordHash: await hash(pins.own),
          kid: { ...KID, ...robin },
        },
        { id: "sky", name: "Sky", kid: KID },
      ],
      "robin",
      settings,
    );
  },
  async Nuvio(pins: Pins, settings: object = {}) {
    localStorage.clear();
    clearNuvioSessionUnlocks();
    localStorage.setItem(SHARED_KEY, JSON.stringify({ accountProvider: "nuvio", ...settings }));
    localStorage.setItem(nuvioKidKey(3), JSON.stringify(KID));
    const place = (profile_index: number, name: string, pin?: string, is_kids = false) => ({
      id: "",
      user_id: "",
      profile_index,
      name,
      is_kids,
      pin_enabled: !!pin,
    });
    saveNuvioState({
      session: null,
      // Sky is a child only by Nuvio's own word.
      profiles: [
        place(1, "Alex"),
        place(2, "Kim", pins.kim),
        place(3, "Robin", pins.own),
        place(4, "Sky", undefined, true),
      ],
      activeProfileIndex: 3,
      lastSyncedAt: null,
    });
    if (pins.kim) await rememberNuvioPin(2, pins.kim);
    if (pins.own) await rememberNuvioPin(3, pins.own);
    return again();
  },
};

const here = () => now.activeProfile?.name;
const ASKS = "Only a grown-up can do this. Enter Kim's PIN.";
const says = (text: string) => document.body.textContent!.includes(text);
const field = () => document.querySelector<HTMLInputElement>('[role="dialog"] input');
const last = () =>
  [...document.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')].at(-1)!;
const type = (pin: string) => fill(last(), pin);
const idOf = (name: string) => now.profiles.find((one) => one.name === name)!.id;
const go = (name: string, opts?: object) =>
  act(async () => void now.selectProfile(idOf(name), opts));

for (const home of ["Pier", "Nuvio"] as const) {
  for (const to of ["Alex", "Sky"])
    test(`${home}: from the list to ${to} only with a grown-up's PIN`, async () => {
      const close = await homes[home]({ kim: KIM, own: OWN });
      try {
        await click(`Switch to ${to}`);
        assert.ok(says(ASKS));
        assert.equal(here(), "Robin");
        await type(OWN);
        assert.equal(here(), "Robin", "the child's own PIN is not enough");
        if (home === "Pier") assert.ok(says("Wrong PIN"));
        await type(KIM);
        assert.equal(here(), to);
        assert.ok(!says(ASKS));
      } finally {
        await close();
      }
    });

  test(`${home}: a grown-up with a PIN types only that one, once`, async () => {
    const close = await homes[home]({ kim: KIM });
    try {
      await click("Switch to Kim");
      assert.ok(says("Enter Kim's PIN"));
      assert.ok(!says(ASKS));
      await type(KIM);
      assert.equal(here(), "Kim");
      assert.ok(!says(ASKS));
      await go("Robin", { unlocked: true });
      assert.equal(here(), "Robin", "a grown-up is asked nothing");
      // Kim's PIN was typed in this run, but not by whoever is here now.
      await go("Kim");
      assert.equal(here(), "Robin");
      if (home === "Pier") assert.ok(says(ASKS));
    } finally {
      await close();
    }
  });

  test(`${home}: nobody is locked in when no grown-up has a PIN`, async () => {
    for (const to of ["Alex", "Kim", "Sky"]) {
      const close = await homes[home]({ own: OWN });
      try {
        await click(`Switch to ${to}`);
        assert.ok(!says("Only a grown-up"));
        assert.equal(here(), to);
      } finally {
        await close();
      }
    }
  });

  test(`${home}: what asks from elsewhere waits for it too, and closing it changes nothing`, async () => {
    const close = await homes[home]({ kim: KIM });
    try {
      await act(async () => now.closePicker());
      if (home === "Pier") await go("Alex", { unlocked: true });
      else await act(async () => assert.equal(setActiveNuvioProfile(1, { unlocked: true }), false));
      assert.ok(says(ASKS));
      await act(
        async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
      );
      assert.equal(field(), null);
      assert.equal(here(), "Robin");
      await go("Alex");
      await type(KIM);
      assert.equal(here(), "Alex");
    } finally {
      await close();
    }
  });

  for (const pin of [KIM, undefined])
    test(`${home}: a restart ${pin ? "is no way out" : "opens the default profile without a PIN"}`, async () => {
      const close = await homes[home](
        { kim: pin },
        { profilePromptInterval: "launch", defaultProfileId: "alex", nuvioDefaultProfileId: "1" },
      );
      try {
        assert.equal(here(), pin ? "Robin" : "Alex");
      } finally {
        await close();
      }
    });
}

test("the PIN of a grown-up who was taken away elsewhere still counts", async () => {
  const kim = { name: "Kim", passwordHash: await hash(KIM) };
  const close = await homes.Pier({});
  try {
    await act(async () => settleKeptPins(now.profiles, [kim]));
    await click("Switch to Alex");
    assert.ok(says(ASKS));
    await type(KIM);
    assert.equal(here(), "Alex");
  } finally {
    await close();
  }
});

/** Changes who is here the way the sync does it. */
const arrives = (change: (people: Roster) => Roster) =>
  act(async () => {
    const replaceWith = change(readLocalRoster());
    assert.ok(applyRoster({ replaceWith, dropLocalIds: [], syncIdByLocalId: {} }));
  });
const PARENT = "8642";
const PARENT_ASKS = "Ask a grown-up to enter the parent PIN.";

for (const wait of ["pinNeeded", "pinWanted"]) {
  const waits = { [wait]: true };
  test(`${wait}: with one grown-up's PIN here, that one opens the way to every grown-up`, async () => {
    for (const phone of [false, true]) {
      const close = await homes.Pier({ kim: KIM, own: OWN }, {}, waits);
      try {
        if (phone) {
          await act(async () => now.closePicker());
          await go("Alex", { unlocked: true });
        } else await click("Switch to Alex");
        assert.ok(says(ASKS));
        await type(OWN);
        assert.equal(here(), "Robin");
        await type(KIM);
        assert.equal(here(), "Alex");
      } finally {
        await close();
      }
    }
  });

  test(`${wait}: with no grown-up's PIN here the way stays free`, async () => {
    for (const to of ["Alex", "Kim"]) {
      const close = await homes.Pier({ own: OWN }, {}, waits);
      try {
        await click(`Switch to ${to}`);
        assert.equal(field(), null);
        assert.equal(here(), to);
      } finally {
        await close();
      }
    }
  });

  test(`${wait}: a PIN that arrives while the list is open counts at once`, async () => {
    let close = await homes.Pier({}, {}, waits);
    try {
      const passwordHash = await hash(KIM);
      await arrives((all) =>
        all.map((one) => (one.name === "Kim" ? { ...one, passwordHash } : one)),
      );
      await act(async () => now.updateProfile("kim", { passwordHash }));
      await click("Switch to Alex");
      assert.ok(says(ASKS));
      // The parent PIN takes over, also in the question that is open.
      const parentPinHash = await hash(PARENT);
      await arrives((all) =>
        all.map((one) => (one.name === "Robin" ? { ...one, kid: { ...KID, parentPinHash } } : one)),
      );
      assert.ok(says(PARENT_ASKS));
      await type(KIM);
      assert.equal(here(), "Robin");
      await type(PARENT);
      assert.equal(here(), "Alex");
    } finally {
      await close();
    }
  });

  test(`${wait}: the only grown-up with a PIN is deleted`, async () => {
    // By another device: the PIN goes on counting, or a child would only have to do that there.
    let close = await homes.Pier({ kim: KIM }, {}, waits);
    try {
      await arrives((all) => all.filter((one) => one.name !== "Kim"));
      assert.equal(now.profiles.length, 3);
      await click("Switch to Alex");
      assert.ok(says(ASKS));
      await type(KIM);
      assert.equal(here(), "Alex");
    } finally {
      await close();
    }
    // Here, by a grown-up: nobody has a PIN any more, and nobody is locked in.
    close = await homes.Pier({ kim: KIM }, {}, waits);
    try {
      await act(async () => now.deleteProfile("kim"));
      assert.equal(now.profiles.length, 3);
      await click("Switch to Alex");
      assert.equal(here(), "Alex");
    } finally {
      await close();
    }
  });

  test(`${wait}: after five wrong tries the right one waits too, also after a restart`, async () => {
    let close = await homes.Pier({ kim: KIM }, {}, waits);
    try {
      await click("Switch to Alex");
      for (let i = 0; i < 5; i++) await type("0000");
      assert.ok(pinWait((await hash(KIM))!) > 0);
      await close();
      close = await again();
      await click("Switch to Alex");
      assert.ok(says(ASKS));
      await type(KIM);
      assert.equal(here(), "Robin");
    } finally {
      await close();
    }
  });
}

for (const pin of [KIM, undefined])
  test(`the faces on the TV ${pin ? "ask for it" : "ask nothing without one"}`, async () => {
    await (
      await homes.Pier({ kim: pin })
    )();
    let closed = 0;
    let who: string | null = null;
    const { useProfiles } = await import("../src/lib/profiles.tsx");
    const Faces = () => {
      who = useProfiles().activeId;
      return <BpWhoIsWatching onClose={() => (closed += 1)} />;
    };
    const root = createRoot(document.getElementById("root")!);
    await act(async () =>
      root.render(
        <ProfilesProvider>
          <Faces />
        </ProfilesProvider>,
      ),
    );
    try {
      const face = document.querySelector<HTMLElement>('[data-bp-who-id="alex"]')!;
      await act(async () => face.click());
      if (pin) {
        assert.ok(says(ASKS));
        assert.equal(who, "robin");
        await type(KIM);
      }
      await act(() => new Promise((done) => setTimeout(done, 900)));
      assert.equal(who, "alex");
      assert.equal(closed, 1);
    } finally {
      await act(async () => root.unmount());
    }
  });

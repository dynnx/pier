import assert from "node:assert/strict";
import { test } from "node:test";
import {
  act,
  again,
  button,
  click,
  fill,
  now,
  parentPin,
  pinField,
  start,
} from "./helpers/profile-editor.tsx";

globalThis.fetch = window.fetch = async () => Response.json({ error: "not here" }, { status: 404 });
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { SHARED_KEY } = await import("../src/lib/settings/profile-store.ts");
const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { clearNuvioSessionUnlocks, nuvioPinWait, rememberNuvioPin, verifyNuvioPin } =
  await import("../src/lib/nuvio/nuvio-profiles.ts");
const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");

type Pins = { alex?: string; kim?: string; own?: string; parent?: string; sister?: string };
const PARENT = "8642";
const OWN = "1111";
const KIM = "1357";
const hash = (pin?: string) => (pin ? hashProfilePassword(pin) : null);
const limits = async (pin?: string) => ({
  age: 7,
  curfewMinutes: 60,
  parentPinHash: await hash(pin),
});

/** Alex (the main profile, open) and Kim are grown-ups, Robin and Sky are children. */
const homes = {
  async Pier(pins: Pins) {
    const close = await start(
      [
        { id: "alex", name: "Alex", passwordHash: await hash(pins.alex) },
        { id: "kim", name: "Kim", passwordHash: await hash(pins.kim) },
        {
          id: "robin",
          name: "Robin",
          passwordHash: await hash(pins.own),
          kid: await limits(pins.parent),
        },
        { id: "sky", name: "Sky", kid: await limits(pins.sister) },
      ],
      "alex",
    );
    return close;
  },
  async Nuvio(pins: Pins) {
    localStorage.clear();
    clearNuvioSessionUnlocks();
    localStorage.setItem(SHARED_KEY, JSON.stringify({ accountProvider: "nuvio" }));
    localStorage.setItem(nuvioKidKey(3), JSON.stringify(await limits(pins.parent)));
    localStorage.setItem(nuvioKidKey(4), JSON.stringify(await limits(pins.sister)));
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
      profiles: [
        place(1, "Alex", pins.alex),
        place(2, "Kim", pins.kim),
        place(3, "Robin", pins.own),
        place(4, "Sky"),
      ],
      activeProfileIndex: 1,
      lastSyncedAt: null,
    });
    if (pins.alex) await rememberNuvioPin(1, pins.alex);
    if (pins.kim) await rememberNuvioPin(2, pins.kim);
    if (pins.own) await rememberNuvioPin(3, pins.own);
    return again();
  },
};

const robin = (home: keyof typeof homes) =>
  home === "Pier"
    ? now.profiles.find((one) => one.name === "Robin")
    : loadNuvioState().profiles.find((one) => one.name === "Robin");
const kid = (home: keyof typeof homes) =>
  home === "Pier"
    ? now.profiles.find((one) => one.name === "Robin")?.kid
    : JSON.parse(localStorage.getItem(nuvioKidKey(3)) ?? "null");
const says = (text: string) => document.body.textContent!.includes(text);

const editorOpens = async () => {
  for (let i = 0; i < 50 && !document.querySelector("[data-profile-editor]"); i += 1)
    await act(() => new Promise((done) => setTimeout(done, 20)));
};
/** Robin's profile, as someone at Alex's open profile gets to it who knows Robin's own PIN. */
const edit = async (home: keyof typeof homes, pins: Pins) => {
  await click("Edit Robin");
  if (!pins.own) return;
  await fill(pinField(), OWN);
  await editorOpens();
  // Alex stays: a PIN typed to edit someone opens nobody's profile (BUG 495).
  if (home === "Pier") assert.equal(now.activeId, "alex");
};

const ways: { name: string; pins: Pins; right: string; asks: string }[] = [
  {
    name: "a parent PIN",
    pins: { parent: PARENT },
    right: PARENT,
    asks: "Ask a grown-up to enter the parent PIN.",
  },
  {
    name: "a parent PIN and the child's own",
    pins: { parent: PARENT, own: OWN },
    right: PARENT,
    asks: "Ask a grown-up to enter the parent PIN.",
  },
  {
    name: "only another child's parent PIN",
    pins: { sister: PARENT, own: OWN },
    right: PARENT,
    asks: "Ask a grown-up to enter the parent PIN.",
  },
  {
    name: "another grown-up's PIN",
    pins: { kim: KIM, own: OWN },
    right: KIM,
    asks: "Enter Kim's PIN.",
  },
];

for (const home of ["Pier", "Nuvio"] as const)
  for (const { name, pins, right, asks } of ways) {
    test(`${home}, ${name}: "Kids profile" goes off only with it`, async () => {
      const close = await homes[home](pins);
      try {
        await edit(home, pins);
        await click("Kids profile");
        await click("Save changes");
        assert.ok(says(asks));
        await fill(pinField(), OWN);
        assert.ok(kid(home), "the child's own PIN, or a guess, is not enough");
        await fill(pinField(), right);
        assert.equal(kid(home) ?? null, null);
      } finally {
        await close();
      }
    });

    test(`${home}, ${name}: more time and a new parent PIN only with it`, async () => {
      const close = await homes[home](pins);
      try {
        await edit(home, pins);
        await click("No limit");
        await click("Save changes");
        assert.ok(says(asks));
        assert.equal(kid(home).curfewMinutes, 60);
        await click("Back");
        await click("1 hour");
        await fill(parentPin(), "9753");
        await click("Save changes");
        assert.ok(says(asks), "a new parent PIN would be the way around");
        await fill(pinField(), right);
        assert.equal(kid(home).parentPinHash, await hash("9753"));
      } finally {
        await close();
      }
    });

    test(`${home}, ${name}: deleting asks for it, also once the switch is off`, async () => {
      const close = await homes[home](pins);
      try {
        await edit(home, pins);
        await click("Kids profile");
        await click("Delete profile");
        // With a grown-up's PIN to ask for, that comes right away and says what is lost.
        if (button("Confirm")) await click("Confirm");
        const asked = () => says(asks) || says("This also deletes their history");
        assert.ok(asked());
        await fill(pinField(), OWN);
        assert.ok(robin(home));
        assert.ok(asked());
      } finally {
        await close();
      }
    });
  }

for (const home of ["Pier", "Nuvio"] as const) {
  test(`${home}: without any PIN nothing is asked, and a new name never is`, async () => {
    let close = await homes[home]({});
    try {
      await edit(home, {});
      await click("Kids profile");
      await click("Save changes");
      assert.equal(kid(home) ?? null, null);
    } finally {
      await close();
    }
    close = await homes[home]({ parent: PARENT });
    try {
      await edit(home, {});
      await click("Save changes");
      assert.equal(says("Ask a grown-up"), false);
      assert.equal(kid(home).parentPinHash, await hash(PARENT));
    } finally {
      await close();
    }
  });

  test(`${home}: a forgotten parent PIN is no dead end for a grown-up with a PIN`, async () => {
    const close = await homes[home]({ alex: "2468", parent: PARENT });
    try {
      await click("Edit Robin");
      await fill(pinField(), "2468");
      await editorOpens();
      await click("Kids profile");
      await click("Save changes");
      assert.equal(kid(home) ?? null, null);
    } finally {
      await close();
    }
  });
}

test("Nuvio: a child edits its own profile, not what a parent decides", async () => {
  const close = await homes.Nuvio({ parent: PARENT });
  try {
    saveNuvioState({ ...loadNuvioState(), activeProfileIndex: 3 });
  } finally {
    await close();
  }
  const closeAgain = await again();
  try {
    await act(async () => now.setPickerView({ kind: "edit", profileId: "3" }));
    assert.ok(says("Only a grown-up can change this."));
    assert.equal(parentPin(), null);
    assert.equal(says("Daily watch time"), false);
  } finally {
    await closeAgain();
  }
});

test("Nuvio: the right PIN of one grown-up is no wrong one of another", async () => {
  await (
    await homes.Nuvio({ kim: KIM })
  )();
  const { profiles, ...rest } = loadNuvioState();
  const sam = { ...profiles[1], profile_index: 5, name: "Sam" };
  saveNuvioState({ ...rest, profiles: [...profiles, sam] });
  await rememberNuvioPin(5, "2468");
  for (let i = 0; i < 4; i += 1) await verifyNuvioPin(2, "0000");
  const close = await again();
  try {
    await edit("Nuvio", {});
    await click("Kids profile");
    await click("Save changes");
    await fill(pinField(), "2468");
    assert.equal(kid("Nuvio") ?? null, null);
    assert.equal(nuvioPinWait(2), 0);
    await verifyNuvioPin(2, "0000");
    assert.ok(nuvioPinWait(2) > 0, "the four before still count");
  } finally {
    await close();
  }
});

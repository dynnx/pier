// BUG 634: "Time's up!" takes a grown-up's own PIN too, as the way out of a child's profile does.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");
const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");
const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { rememberNuvioPin } = await import("../src/lib/nuvio/nuvio-profiles.ts");
const { useProfiles } = await import("../src/lib/profiles.tsx");
const { CurfewLockdown } = await import("../src/components/curfew-guard.tsx");
const { BpCurfewLock } = await import("../src/views/big-picture/bp-curfew-lock.tsx");

const GROWN_UP = "1357";
const OWN = "1111";
const PARENT = "2468";
const ASKS = "Only a grown-up can do this. Enter Alex's PIN.";
type Pins = { alex?: string; sam?: string; parent?: string };
type Home = "Pier" | "Nuvio";

/** Sam's time is up. Whose PINs there are is up to the test. */
async function timeUp(home: Home, pins: Pins, screen: "computer" | "tv" = "computer") {
  twoPeople(home);
  const limits = {
    age: 7,
    curfewMinutes: 30,
    parentPinHash: pins.parent ? await hashProfilePassword(pins.parent) : null,
  };
  if (home === "Nuvio") {
    localStorage.setItem(nuvioKidKey(2), JSON.stringify(limits));
    const state = loadNuvioState();
    for (const [i, pin] of [pins.alex, pins.sam].entries()) {
      Object.assign(state.profiles[i], { pin_enabled: !!pin });
      if (pin) await rememberNuvioPin(i + 1, pin);
    }
    saveNuvioState(state);
  } else {
    const kept = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
    for (const [i, pin] of [pins.alex, pins.sam].entries())
      if (pin) kept.profiles[i].passwordHash = await hashProfilePassword(pin);
    kept.profiles[1].kid = limits;
    localStorage.setItem(PROFILES_KEY, JSON.stringify(kept));
  }
  let opened = 0;
  const Lock = screen === "tv" ? BpCurfewLock : CurfewLockdown;
  const Screen = () => {
    const { activeProfile } = useProfiles();
    return activeProfile?.name === "Sam" ? (
      <Lock profile={activeProfile} onUnlock={() => (opened += 1)} onSwitch={() => {}} />
    ) : null;
  };
  const root = document.createElement("div");
  root.dataset.bpRoot = "";
  document.body.append(root);
  const close = await mount(<Screen />);
  await open("Sam");
  return {
    opened: () => opened,
    close: async () => {
      await close();
      root.remove();
    },
  };
}

const says = (text: string) => document.body.textContent!.includes(text);
const field = () => document.querySelector<HTMLInputElement>('input[inputmode="numeric"]');
async function type(pin: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    set.call(field(), pin);
    field()!.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await wait(700);
}
const press = (name: string) =>
  act(async () => {
    const all = [...document.querySelectorAll("button")];
    const found = all.find((one) => one.textContent?.trim() === name);
    assert.ok(found, `there is "${name}"`);
    found.click();
  });
async function dial(pin: string) {
  for (const digit of pin) await press(digit);
  await wait(700);
}

for (const home of ["Pier", "Nuvio"] as const) {
  test(`${home}: without a parent PIN a grown-up's own ends it, the child's own never`, async () => {
    const here = await timeUp(home, { alex: GROWN_UP, sam: OWN });
    try {
      assert.ok(says(ASKS));
      await type(OWN);
      assert.equal(here.opened(), 0);
      await type(GROWN_UP);
      assert.equal(here.opened(), 1);
    } finally {
      await here.close();
    }
  });

  test(`${home}: with a parent PIN both do, and a child's own still does not`, async () => {
    const here = await timeUp(home, { alex: GROWN_UP, sam: OWN, parent: PARENT });
    try {
      assert.ok(says("Enter the parent PIN or Alex's PIN."));
      await type(OWN);
      assert.equal(here.opened(), 0);
      await type(PARENT);
      await type(GROWN_UP);
      assert.equal(here.opened(), 2);
    } finally {
      await here.close();
    }
  });

  test(`${home}: a child's own PIN alone is no way`, async () => {
    const here = await timeUp(home, { sam: OWN });
    try {
      assert.equal(field(), null);
      assert.ok(says("Ask a grown-up to switch profiles."));
    } finally {
      await here.close();
    }
  });

  test(`${home}, on the TV: the same with a remote`, async () => {
    const here = await timeUp(home, { alex: GROWN_UP, sam: OWN }, "tv");
    try {
      await wait(450);
      assert.ok(says(ASKS));
      await press("Enter Alex's PIN");
      assert.ok(says("Grown-ups only") && says(ASKS));
      await dial(OWN);
      assert.equal(here.opened(), 0);
      await dial(GROWN_UP);
      assert.equal(here.opened(), 1);
    } finally {
      await here.close();
    }
  });
}

test("with only a parent PIN nobody else is named, on the TV as well", async () => {
  for (const screen of ["computer", "tv"] as const) {
    const here = await timeUp("Pier", { parent: PARENT }, screen);
    try {
      await wait(450);
      assert.ok(says("A grown-up can enter the parent PIN for 30 more minutes."));
      if (screen === "tv") {
        await press("Enter parent PIN");
        assert.ok(says("Ask a grown-up to enter the parent PIN."));
        await dial(PARENT);
      } else await type(PARENT);
      assert.equal(here.opened(), 1);
    } finally {
      await here.close();
    }
  }
});

test("a grown-up's PIN is no wrong try for the parent PIN, and a wrong one counts for both", async () => {
  const { pinCheck, pinOr, pinWait } = await import("../src/lib/pin-tries.ts");
  const parent = await hashProfilePassword(PARENT);
  const alex = await hashProfilePassword(GROWN_UP);
  const check = pinOr(parent, pinCheck(alex));
  for (let i = 0; i < 6; i++) assert.deepEqual(await check(GROWN_UP), { ok: true });
  assert.equal(pinWait(parent), 0);
  for (let i = 0; i < 5; i++) assert.deepEqual(await check(OWN), { ok: false });
  assert.ok(pinWait(parent) > 0 && pinWait(alex) > 0 && check.wait() > 0);
  assert.deepEqual(await check(PARENT), { ok: false });
});

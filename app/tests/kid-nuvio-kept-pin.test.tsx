import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, twoPeople, wait } from "./helpers/two-people.tsx";

const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { clearNuvioSessionUnlocks, pullNuvioProfiles, rememberNuvioPin, setActiveNuvioProfile } =
  await import("../src/lib/nuvio/nuvio-profiles.ts");
const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");
const { leavePin, moreTimePin, anyGrownUpPin } = await import("../src/lib/grown-up-pin.ts");
const { anyGrownUpPin: tvPin } = await import("../src/lib/any-grown-up-pin.ts");
const { buildBackup } = await import("../src/lib/backup.ts");
const { pinWait } = await import("../src/lib/pin-tries.ts");

type Person = { profile_index: number; name: string; is_kids?: boolean; pin_enabled?: boolean };
const ALEX: Person = { profile_index: 1, name: "Alex" };
const SAM: Person = { profile_index: 2, name: "Sam", is_kids: true };
const ANN: Person = { profile_index: 3, name: "Ann", pin_enabled: true };

/** Whom Nuvio has now; another device may change that. */
let roster: Person[] = [];
globalThis.fetch = window.fetch = async (url) =>
  Response.json(String(url).includes("sync_pull_profiles") ? roster : {});
const says = async (...people: Person[]) => {
  roster = people;
  await act(async () => void (await pullNuvioProfiles()));
  await wait();
};
const signIn = (id: string, people: Person[], active = 2) =>
  saveNuvioState({
    ...loadNuvioState(),
    session: { access_token: "made-up", user: { id } } as never,
    profiles: people as never,
    activeProfileIndex: active,
  });
const sam = () => now.profiles.find((one) => one.name === "Sam")!;

/** Sam's profile is open. Ann is the only grown-up with a PIN, typed here once unless `unknown`. */
async function home({ unknown = false } = {}) {
  twoPeople("Nuvio");
  clearNuvioSessionUnlocks();
  localStorage.removeItem(nuvioKidKey(2));
  signIn("home", [ALEX, SAM, ANN]);
  if (!unknown) await rememberNuvioPin(3, "1357");
  return mount(null);
}

test("a child stays in when another device removes the last Nuvio grown-up with a PIN (BUG 767)", async () => {
  const close = await home();
  try {
    assert.ok(leavePin(now.profiles, sam()), "Ann's PIN is asked while she is here");
    await says(ALEX, SAM);
    assert.deepEqual(
      now.profiles.map((one) => one.name),
      ["Alex", "Sam"],
    );
    const ask = leavePin(now.profiles, sam());
    assert.deepEqual(ask?.names, ["Ann"]);
    await act(async () => assert.equal(setActiveNuvioProfile(1), false, "Sam can't leave"));
    assert.equal(loadNuvioState().activeProfileIndex, 2);
    assert.ok(moreTimePin(now.profiles, sam()), "nor get more time");
    const tv = tvPin(now.profiles)!;
    assert.ok(tv, "and the TV asks before it changes a limit");
    assert.equal(await tv("0000"), false);
    assert.equal(await tv("1357"), true);
    assert.equal(await ask!.verify("0000"), false);
    assert.equal(await ask!.verify("1357"), true);
    // A restart, and another round with the same people.
    await says(ALEX, SAM);
    assert.ok(leavePin(now.profiles, sam()));
  } finally {
    await close();
  }
});

test("it is asked too once Ann was made a child's profile elsewhere, and wrong ones wait", async () => {
  const close = await home();
  try {
    await says(ALEX, SAM, { ...ANN, is_kids: true });
    const ask = leavePin(now.profiles, sam())!;
    assert.deepEqual(ask.names, ["Ann"]);
    for (let i = 0; i < 5; i += 1) assert.equal(await ask.verify("0000"), false);
    assert.ok(ask.verify.wait!() > 0);
    assert.equal(await ask.verify("1357"), false, "not during the wait");
  } finally {
    await close();
  }
});

test("a kept Nuvio PIN ends with a new one, or with the last child", async () => {
  const close = await home();
  try {
    await says(ALEX, SAM);
    assert.ok(leavePin(now.profiles, sam()));
    await says({ ...ALEX, pin_enabled: true }, SAM);
    assert.deepEqual(leavePin(now.profiles, sam())?.names, ["Alex"]);
    await says(ALEX, SAM);
    assert.equal(leavePin(now.profiles, sam()), null, "Alex took it off, so nothing is asked");

    signIn("home", [ALEX, SAM, ANN]);
    await rememberNuvioPin(3, "1357");
    await says(ALEX, SAM);
    assert.ok(anyGrownUpPin(now.profiles));
    await says(ALEX);
    assert.equal(anyGrownUpPin(now.profiles), null);
    await says(ALEX, SAM);
    assert.equal(leavePin(now.profiles, sam()), null);
  } finally {
    await close();
  }
});

test("nobody is asked for a PIN this device never knew, or that Ann took off herself", async () => {
  let close = await home({ unknown: true });
  try {
    await says(ALEX, SAM);
    assert.equal(leavePin(now.profiles, sam()), null);
    assert.equal(tvPin(now.profiles), null);
    await act(async () => assert.equal(setActiveNuvioProfile(1), true));
  } finally {
    await close();
  }
  close = await home();
  try {
    await says(ALEX, SAM, { ...ANN, pin_enabled: false });
    assert.equal(leavePin(now.profiles, sam()), null);
  } finally {
    await close();
  }
});

test("a kept Nuvio PIN counts in its own account only, and never among Pier's own people", async () => {
  const close = await home();
  const pier = [
    { id: "alex", name: "Alex", isPrimary: true },
    { id: "sam", name: "Sam", kid: { parentPinHash: null } },
  ];
  try {
    await says(ALEX, SAM);
    assert.ok(tvPin(now.profiles));
    assert.equal(leavePin(pier, pier[1]), null);
    assert.equal(tvPin(pier), null);
    const kept = Object.keys(localStorage).filter((key) => key.includes("pin-kept"));
    assert.equal(kept.length, 1);
    const [{ passwordHash }] = JSON.parse(localStorage.getItem(kept[0])!);
    assert.equal(pinWait(passwordHash), 0);
    assert.ok(!JSON.stringify(await buildBackup()).includes(passwordHash), "in no backup");

    await act(async () => signIn("other", [ALEX, SAM]));
    await says(ALEX, SAM);
    assert.equal(leavePin(now.profiles, sam()), null);
    await act(async () => signIn("home", [ALEX, SAM]));
    await says(ALEX, SAM);
    assert.ok(leavePin(now.profiles, sam()), "back in the first account it still counts");
  } finally {
    await close();
  }
});

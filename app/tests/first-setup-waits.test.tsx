import assert from "node:assert/strict";
import test from "node:test";
import { act, again, button, click, now, start } from "./helpers/profile-editor.tsx";

const { welcomeGate } = await import("../src/lib/onboarding.tsx");
const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { SHARED_KEY } = await import("../src/lib/settings/profile-store.ts");
const { pullNuvioProfiles } = await import("../src/lib/nuvio/nuvio-profiles.ts");

/** What an install that was never set up opens now. */
const setup = () =>
  welcomeGate({
    onboarded: false,
    welcomed: false,
    kid: !!now.activeProfile?.kid,
    classic: false,
    bigPicture: false,
  });
const kid = { age: 7, curfewMinutes: null, parentPinHash: null };

type Kept = Parameters<typeof saveNuvioState>[0];
const place = (profile_index: number, name: string, is_kids = false) => ({
  id: "",
  user_id: "",
  profile_index,
  name,
  is_kids,
});
const nuvio = (
  profiles: Kept["profiles"],
  activeProfileIndex: number,
  session: Kept["session"] = null,
) => {
  localStorage.clear();
  localStorage.setItem(SHARED_KEY, JSON.stringify({ accountProvider: "nuvio" }));
  saveNuvioState({ session, profiles, activeProfileIndex, lastSyncedAt: null });
};

test("setup waits on a child's profile, and the list leads to a grown-up without any PIN", async () => {
  const close = await start(
    [
      { id: "alex", name: "Alex" },
      { id: "sam", name: "Sam", kid },
    ],
    "sam",
  );
  try {
    assert.equal(setup(), "none");
    await click("Switch to Alex");
    assert.equal(now.activeProfile?.name, "Alex");
    assert.equal(setup(), "welcome");
  } finally {
    await close();
  }
});

test("the only profile is never a child's, so setup opens on it", async () => {
  const close = await start([{ id: "sam", name: "Sam", kid }], "sam");
  try {
    assert.ok(!now.activeProfile?.kid);
    assert.equal(setup(), "welcome");
  } finally {
    await close();
  }
});

test("a Nuvio account with only children's profiles still has a way to a grown-up's", async () => {
  const children = [place(2, "Sam", true), place(3, "Robin")];
  nuvio(children, 2, {
    access_token: "made-up",
    refresh_token: "made-up",
    expires_at: Date.now() / 1000 + 9000,
    token_type: "bearer",
    user: { id: "made-up" },
  });
  localStorage.setItem(nuvioKidKey(3), JSON.stringify(kid));
  const before = globalThis.fetch;
  globalThis.fetch = window.fetch = async (url) =>
    Response.json(String(url).includes("profiles") ? children : []);
  const close = await again();
  try {
    assert.equal(setup(), "none");
    assert.deepEqual(
      now.profiles.map((one) => [one.name, !!one.kid]),
      [
        ["Primary", false],
        ["Sam", true],
        ["Robin", true],
      ],
      "the TV shows these",
    );
    await click("Switch to Primary");
    assert.equal(now.activeProfile?.id, "nuvio-1");
    assert.equal(setup(), "welcome");

    await act(async () => void (await pullNuvioProfiles()));
    assert.equal(now.activeProfile?.id, "nuvio-1", "Nuvio's answer does not send them back");
    await act(async () => now.openPicker());
    assert.ok(button("Add profile"), "and a real profile can be made");
  } finally {
    await close();
    globalThis.fetch = window.fetch = before;
  }
});

test("a Nuvio account with a grown-up in it gets nobody added", async () => {
  nuvio([place(2, "Sam", true), place(4, "Kim")], 2);
  const close = await again();
  try {
    assert.deepEqual(
      now.profiles.map((one) => one.name),
      ["Sam", "Kim"],
    );
    await click("Switch to Kim");
    assert.equal(setup(), "welcome");
  } finally {
    await close();
  }
});

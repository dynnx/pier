import assert from "node:assert/strict";
import test from "node:test";
import { act, again, button, click, fill, now, pinField } from "./helpers/profile-editor.tsx";

const { SHARED_KEY } = await import("../src/lib/settings/profile-store.ts");
const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { clearNuvioSessionUnlocks } = await import("../src/lib/nuvio/nuvio-profiles.ts");
const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");

type Row = { profile_index: number; name: string; pin_enabled: boolean };
let there: Row[];
/** The calls Nuvio does not take. */
let refused: string[];
const row = (profile_index: number, name: string, pin_enabled = false) => ({
  id: "",
  user_id: "acc",
  profile_index,
  name,
  pin_enabled,
});

async function start(rows: Row[]) {
  localStorage.clear();
  clearNuvioSessionUnlocks();
  there = rows;
  refused = [];
  globalThis.fetch = window.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (refused.some((name) => url.includes(name))) throw new TypeError("no network");
    if (url.includes("sync_pull_profiles")) return Response.json(there);
    if (url.includes("sync_push_profiles"))
      there = body.p_profiles.map((one: Row) => ({
        ...row(one.profile_index, one.name),
        pin_enabled: !!there.find((old) => old.profile_index === one.profile_index)?.pin_enabled,
      }));
    for (const [name, on] of [
      ["set_profile_pin", true],
      ["clear_profile_pin", false],
    ] as const)
      if (url.includes(name))
        there = there.map((one) =>
          one.profile_index === body.p_profile_id ? { ...one, pin_enabled: on } : one,
        );
    return Response.json({ unlocked: true });
  };
  localStorage.setItem(SHARED_KEY, JSON.stringify({ accountProvider: "nuvio" }));
  saveNuvioState({
    session: { access_token: "made-up", user: { id: "acc" } } as never,
    profiles: rows as never,
    activeProfileIndex: 1,
    lastSyncedAt: null,
  });
  return again();
}
const says = (text: string) => document.body.textContent!.includes(text);
const FAILED = "Could not save. Try again.";
async function until(ready: () => boolean, what: string) {
  for (let i = 0; i < 100 && !ready(); i += 1)
    await act(async () => void (await new Promise((done) => setTimeout(done, 50))));
  assert.ok(ready(), what);
}
const here = (slot: number) => loadNuvioState().profiles.find((p) => p.profile_index === slot);

test("a PIN that Nuvio did not take says so, and can be tried again at once", async () => {
  const close = await start([row(1, "Alex"), row(2, "Kim")]);
  try {
    refused = ["set_profile_pin"];
    await click("Edit Kim");
    const security = [...document.querySelectorAll("button")].find((one) =>
      one.textContent?.startsWith("Security"),
    );
    await act(async () => security!.click());
    await click("Set PIN");
    await fill(pinField(), "1357");
    await fill(pinField(), "1357");
    await until(() => says(FAILED), "it says that it failed");
    assert.ok(!here(2)?.pin_enabled);
    refused = [];
    await fill(pinField(), "1357");
    await fill(pinField(), "1357");
    await until(() => !!here(2)?.pin_enabled, "now it is set");
    assert.ok(!says(FAILED));
  } finally {
    await close();
  }
});

test("a new Nuvio profile that was not saved stays in its form, and leaves nothing behind", async () => {
  const close = await start([row(1, "Alex")]);
  try {
    refused = ["sync_push_profiles"];
    await click("Add profile");
    await fill(
      document.querySelector<HTMLInputElement>("[data-profile-picker] input[type=text]"),
      "Robin",
    );
    await click("Kids profile");
    await click("Create profile");
    await until(() => !button("Create profile")?.disabled, "it can be tried again");
    assert.equal(here(2), undefined);
    assert.equal(localStorage.getItem(nuvioKidKey(2)), null);
    assert.equal(now.pickerOpen, true);
    // Another device has taken the second place by now.
    refused = [];
    there = [...there, row(2, "Kim")];
    await click("Create profile");
    await until(() => there.length === 3, "it is saved");
    await until(() => !!localStorage.getItem(nuvioKidKey(3)), "the limits are at its own place");
    assert.equal(localStorage.getItem(nuvioKidKey(2)), null, "Kim is no child");
  } finally {
    await close();
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  again,
  asksFor,
  button,
  click,
  fill,
  now,
  pinField,
} from "./helpers/profile-editor.tsx";

globalThis.fetch = window.fetch = async () => Response.json({ error: "not here" }, { status: 404 });
const { SHARED_KEY } = await import("../src/lib/settings/profile-store.ts");
const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { clearNuvioSessionUnlocks, rememberNuvioPin } =
  await import("../src/lib/nuvio/nuvio-profiles.ts");

const place = (profile_index: number, name: string, locked: boolean) => ({
  id: "",
  user_id: "",
  profile_index,
  name,
  is_kids: false,
  pin_enabled: locked,
});

/** Alex, a grown-up with a PIN, was here last. Robin is a child with a PIN of its own, Kim has none. */
async function start() {
  localStorage.clear();
  clearNuvioSessionUnlocks();
  localStorage.setItem(SHARED_KEY, JSON.stringify({ accountProvider: "nuvio" }));
  saveNuvioState({
    session: null,
    profiles: [place(1, "Alex", true), place(2, "Robin", true), place(3, "Kim", false)],
    activeProfileIndex: 1,
    lastSyncedAt: null,
  });
  await rememberNuvioPin(1, "2468");
  await rememberNuvioPin(2, "1111");
  return again();
}

/** Checking a PIN takes a moment on purpose. */
async function until(ready: () => boolean) {
  for (let i = 0; i < 100 && !ready(); i += 1)
    await act(async () => void (await new Promise((done) => setTimeout(done, 50))));
  assert.ok(ready());
}

for (const press of ["Add profile", "Edit Robin", "Edit Kim"])
  test(`Nuvio: "${press}" over a locked grown-up's profile asks for that one's PIN`, async () => {
    const close = await start();
    try {
      await click(press);
      if (press === "Edit Robin") {
        assert.ok(asksFor("Robin"));
        await fill(pinField(), "1111");
        await until(() => !asksFor("Robin"));
      }
      assert.ok(asksFor("Alex"));
      await fill(pinField(), "1111");
      await until(() => document.body.textContent!.includes("Not signed in to Nuvio"));
      assert.ok(asksFor("Alex"), "the child's own PIN opens nothing");
      assert.equal(button("Save changes") ?? button("Create profile"), undefined);
      assert.equal(button("Delete profile"), undefined);
      assert.equal(loadNuvioState().profiles.length, 3);
      await fill(pinField(), "2468");
      await until(() => !asksFor("Alex"));
      assert.equal(now.pickerOpen, true, "Alex goes on with what was asked for");
      assert.ok(button(press === "Add profile" ? "Create profile" : "Save changes"));
    } finally {
      await close();
    }
  });

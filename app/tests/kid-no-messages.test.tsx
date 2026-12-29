import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, open, twoPeople } from "./helpers/two-people.tsx";

const { DmLauncher } = await import("../src/components/dm/dm-launcher.tsx");
const { requestDmToastPreview, requestOpenDm } = await import("../src/lib/social/dm-store.ts");
const { applyAuthResult } = await import("../src/lib/theme-auth.ts");

const inbox = () => document.querySelector('[role="dialog"][aria-label="Messages"]');
const popup = () => document.body.textContent?.includes("found your profile through a review");

for (const kept of ["Pier", "Nuvio"] as const) {
  test(`a child's profile shows none of the grown-up's messages (${kept})`, async () => {
    twoPeople(kept);
    const user = { id: "u1", username: "alex" };
    applyAuthResult({ token: "t", user });
    const close = await mount(<DmLauncher />);
    try {
      await act(async () => requestOpenDm());
      assert.ok(inbox(), "the grown-up's own list opens");
      await act(async () => requestDmToastPreview());
      assert.ok(popup(), "and a message pops up");

      await open("Sam");
      // Someone signed in on the child's own profile must not make a difference.
      await act(async () => applyAuthResult({ token: "t", user }));
      assert.ok(!inbox(), "the open list closes with the switch");
      await act(async () => {
        requestOpenDm();
        requestDmToastPreview();
      });
      assert.ok(!inbox());
      assert.ok(!popup());

      await open("Alex");
      assert.ok(!inbox(), "nothing opens by itself on the way back");
      await act(async () => requestOpenDm());
      assert.ok(inbox());
    } finally {
      await close();
    }
  });
}

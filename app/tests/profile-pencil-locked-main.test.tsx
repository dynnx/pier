// BUG 495: the pencil with the own PIN opens the own editor, whether the main profile is open or locked.
import assert from "node:assert/strict";
import test from "node:test";
import { click, fill, now, pinField, start } from "./helpers/profile-editor.tsx";

const { hashProfilePassword } = await import("../src/lib/profile-password.ts");

for (const locked of [true, false])
  test(`the main profile is ${locked ? "locked" : "open"}: Robin edits the own one`, async () => {
    const passwordHash = await hashProfilePassword("1111");
    const close = await start(
      [
        {
          id: "alex",
          name: "Alex",
          passwordHash: locked ? await hashProfilePassword("2468") : null,
        },
        { id: "robin", name: "Robin", passwordHash },
      ],
      "alex",
    );
    try {
      await click("Edit Robin");
      await fill(pinField(), "1111");
      assert.ok(document.querySelector("[data-profile-editor]"), document.body.textContent!);
      assert.equal(now.activeId, locked ? "robin" : "alex");
    } finally {
      await close();
    }
  });

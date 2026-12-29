// BUG 579: a profile made from "Who's watching?" opens at once, one made in Settings leaves whoever is here.
import assert from "node:assert/strict";
import test from "node:test";
import { act, again, click, fill, now, start } from "./helpers/profile-editor.tsx";

async function make(name: string) {
  await fill(document.querySelector("[data-profile-picker] input[maxlength='32']"), name);
  await click("Create profile");
  const made = now.profiles.find((one) => one.name === name);
  assert.ok(made);
  assert.ok(!now.pickerOpen, "the form is gone");
  return made.id;
}

for (const from of ["the list", "Settings"])
  test(`a profile made from ${from} ${from === "Settings" ? "leaves whoever is here" : "opens"}`, async () => {
    let close = await start([{ id: "alex", name: "Alex" }], "alex", {
      profilePromptInterval: "never",
    });
    try {
      if (from === "Settings") {
        await act(async () => now.closePicker());
        await act(async () => now.openPicker({ kind: "create" }));
      } else await click("Add profile");
      const id = await make("Robin");
      const here = from === "Settings" ? "alex" : id;
      assert.equal(now.activeProfile?.id, here);

      await close();
      close = await again();
      assert.equal(now.activeProfile?.id, here, "also after a restart");
      assert.ok(document.body.textContent!.includes("Robin"), "it is in the list");
    } finally {
      await close();
    }
  });

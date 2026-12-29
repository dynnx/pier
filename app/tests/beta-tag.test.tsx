// Pier Beta says so beside its name, in every menu style that shows the name.
// A file of its own: whether this is the beta is read once, before anything else of the app.
import assert from "node:assert/strict";
import test from "node:test";

Object.assign(globalThis, { asPierBeta: true });
const { MENUS, withMenu } = await import("./helpers/menu-brands.tsx");

for (const menu of MENUS)
  test(`${menu.name}: a small Beta right after the name, none when folded`, () =>
    withMenu(menu, (folded) => {
      const tags = [...document.querySelectorAll("[data-beta-tag]")];
      assert.deepEqual(tags.map((it) => it.textContent), folded ? [] : ["Beta"]);
      if (!folded) assert.equal(tags[0].previousSibling?.textContent, "Pier");
    }));

test("a name of the user's own as a picture has it, too", async () => {
  for (const menu of MENUS.slice(0, 3))
    await withMenu(
      { ...menu, settings: { ...menu.settings, customLogoWordmark: "data:image/png;base64,AA" } },
      (folded) => {
        const tags = document.querySelectorAll("[data-beta-tag]");
        assert.equal(tags.length, folded ? 0 : 1, menu.name);
        if (!folded) assert.equal(tags[0].previousElementSibling?.tagName, "IMG");
      },
    );
});

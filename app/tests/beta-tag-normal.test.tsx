// The normal Pier: only its name, in every menu style.
import assert from "node:assert/strict";
import test from "node:test";
import { MENUS, withMenu } from "./helpers/menu-brands.tsx";

for (const menu of MENUS)
  test(`${menu.name}: the name stands alone`, () =>
    withMenu(menu, (folded) => {
      assert.equal(document.querySelector("[data-beta-tag]"), null);
      const names = [...document.querySelectorAll("span")].filter((it) => it.textContent === "Pier");
      if (!folded) assert.equal(names.length, 1);
    }));

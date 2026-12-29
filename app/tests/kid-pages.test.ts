import assert from "node:assert/strict";
import test from "node:test";
import { childMustLeave } from "../src/lib/kid-pages";
import { navigateUnderPreview } from "../src/lib/player/docked-navigation";

test("a film in its own small window keeps no child on a grown-up's page, and goes on playing", () => {
  for (const dock of [{ pipDocked: true }, { sportsDocked: true }]) {
    for (const page of ["settings", "addons", "discover"]) assert.ok(childMustLeave(page, dock));
    for (const page of ["kids", "meta", "collection"]) assert.ok(!childMustLeave(page, dock));
    const film = { kind: "player", src: dock };
    const next = navigateUnderPreview([{ kind: "discover" }, film] as never, () => [
      { kind: "kids" } as never,
    ]);
    assert.deepEqual(next, [{ kind: "kids" }, film]);
  }
});

test("a film that fills the page is left alone", () => {
  assert.ok(!childMustLeave("player", {}));
  assert.ok(!childMustLeave("settings", { pipDocked: false }));
  assert.ok(childMustLeave("settings", null));
});

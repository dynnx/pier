// An audiobook has no picture: it fills Pier's window, but never makes the whole computer full screen.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fillsPage, fillsScreen } from "../src/lib/kid-pages.ts";

const book = { url: "https://books.test/s/1", ownServer: { serverId: "a", itemId: "b" } };
test("sound alone fills the window, not the screen", () => {
  assert.equal(fillsPage(book), true);
  assert.equal(fillsScreen(book), false);
  assert.equal(fillsScreen({ url: "/Music/Book one.M4B" }), false);
  assert.equal(fillsScreen({ url: "https://a.test/one.mp3?key=1" }), false);
});
test("a film still takes the whole screen, a docked one does not", () => {
  assert.equal(fillsScreen({ url: "/Movies/Film.mkv" }), true);
  assert.equal(fillsScreen({ url: "https://a.test/play?name=song.mp3" }), true);
  assert.equal(fillsScreen({ url: "/Movies/Film.mkv", pipDocked: true }), false);
  assert.equal(fillsScreen(null), false);
});
test("the app asks this before it goes full screen", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const call = app.slice(app.indexOf("useFilmFullscreen(\n"));
  assert.match(call.slice(0, 200), /fillsScreen\(player\)/);
});

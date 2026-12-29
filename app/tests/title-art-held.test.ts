import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
const dom = new JSDOM("<div id=r></div>", { url: "http://localhost/" });
Object.assign(globalThis, { document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const art = await import("../src/lib/title-art");
const pictures = await import("../src/lib/title-pictures");
const id = "0123456789abcdef";
test("lists that use the book show an own picture once it is there", async () => {
  pictures.forgetTitlePicturesForTests();
  art.setTitleArt(["tt1"], "backdrop", `pic:${id}`);
  const List = () => {
    art.useTitleArtBook();
    return h("i", null, art.titleArt("tt1", "backdrop") ? "own" : "original");
  };
  const One = () => h("b", null, art.useTitleArt("tt1", "backdrop") ? "own" : "original");
  const root = createRoot(document.getElementById("r")!);
  await act(async () => root.render([h(List, { key: 1 }), h(One, { key: 2 })]));
  await act(async () => pictures.takeTitlePicture(id, `data:image/jpeg;base64,${"A".repeat(400)}`));
  assert.equal(document.querySelector("b")!.textContent, "own", "control");
  assert.equal(document.querySelector("i")!.textContent, "own");
});

const A = "https://image.tmdb.org/t/p/w500/a.jpg";
const B = "https://image.tmdb.org/t/p/w500/b.jpg";
const picture = (letter: string, length: number) =>
  `data:image/jpeg;base64,${letter.repeat(length)}`;
const people = (...ids: string[]) => {
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: ids[0], profiles: ids.map((id, i) => ({ id, isPrimary: !i })) }),
  );
  art.reloadTitleArt();
};

test("the pictures chosen before reach the people of both kinds of account", () => {
  localStorage.clear();
  localStorage.setItem("harbor.account-provider", "nuvio");
  localStorage.setItem("harbor:title-posters", JSON.stringify({ tt1: A }));
  people("one", "two");
  assert.equal(art.titleArt("tt1", "poster"), A);
  localStorage.setItem("harbor.account-provider", "stremio");
  art.reloadTitleArt();
  assert.equal(art.titleArt("tt1", "poster"), A);
});

test("two titles that had the same picture before stay two titles", () => {
  localStorage.clear();
  localStorage.setItem("harbor:title-backdrops", JSON.stringify({ "kitsu:1": A, "kitsu:2": A }));
  people("one");
  art.setTitleArt(["kitsu:1"], "backdrop", B);
  assert.equal(art.titleArt("kitsu:2", "backdrop"), A);
});

test("a backup brings back the good copy of a picture that only came along small", async () => {
  pictures.forgetTitlePicturesForTests();
  await pictures.loadTitlePictures();
  const one = "00112233445566778899aabbccddeeff";
  pictures.takeTitlePicture(one, picture("A", 400));
  await new Promise((done) => setTimeout(done, 20));
  await pictures.keepTitlePicture({ small: picture("A", 400), full: picture("B", 4000) }, one);
  assert.equal((await pictures.savedTitlePictures())![one].full, picture("B", 4000));
});

test("a place that puts the chosen logo on top can still ask for the original", async () => {
  localStorage.clear();
  people("one");
  art.setTitleArt(["tt1"], "logo", A);
  const { peekCachedLogo } = await import("../src/lib/logo");
  const film = { id: "tt1", type: "movie", name: "Film", logo: B } as never;
  assert.equal(peekCachedLogo("", film), A);
  assert.equal(peekCachedLogo("", film, { original: true }), B);
});

test("the title page itself shows the chosen poster", async () => {
  const { readFileSync } = await import("node:fs");
  const page = readFileSync(new URL("../src/views/detail.tsx", import.meta.url), "utf8");
  // Both kinds of title page: beside the title and full screen.
  assert.equal(page.match(/poster=\{chosenPoster \?\? poster\}/g)?.length, 2);
});

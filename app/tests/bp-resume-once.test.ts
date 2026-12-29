// "Read the Manga" and the Continue row open the reader by themselves, but only the first time.
import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/two-people.tsx";
const { enterBigPicture, getBigPictureState, popBigPicture, pushBigPicture, resumedBigPicture } =
  await import("../src/lib/big-picture.tsx");
const { bpMetaOf, forgetBpTitles, lockBpMeta, forceBpMeta } =
  await import("../src/views/big-picture/bp-focus-meta.ts");

const listing = { key: "a:1", id: 1, title: "Harbor Lights", altTitles: [], genres: [] };
const top = () => getBigPictureState().stack.at(-1)!;

test("Back to a manga that opened in the reader shows its page", () => {
  enterBigPicture();
  pushBigPicture({ kind: "manga-title", listing, resume: true } as never);
  const depth = getBigPictureState().stack.length;
  resumedBigPicture(listing as never);
  const page = top();
  assert.ok(page.kind === "manga-title" && !page.resume && page.listing === listing);
  assert.equal(getBigPictureState().stack.length, depth);
  pushBigPicture({ kind: "detail", metaId: "series:anilist:5" });
  resumedBigPicture(listing as never);
  assert.equal(top().kind, "detail", "another page is never replaced");
  popBigPicture();
  assert.equal(top(), page);
});

test("the next person gets nothing of the titles the last one opened", () => {
  lockBpMeta({ id: "anilist:5", type: "series", name: "Harbor Lights" });
  forceBpMeta(null);
  assert.ok(bpMetaOf("anilist:5"));
  forgetBpTitles();
  assert.equal(bpMetaOf("anilist:5"), null);
});

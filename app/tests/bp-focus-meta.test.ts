import assert from "node:assert/strict";
import test from "node:test";
import {
  bpMetaOf,
  forceBpMeta,
  lockBpMeta,
  publishBpMeta,
  readBpMeta,
  refreshBpMeta,
} from "../src/views/big-picture/bp-focus-meta";
import type { Meta } from "../src/lib/cinemeta";

const title = (id: string, background?: string): Meta => ({
  id,
  type: "movie",
  name: id,
  background,
});

test("a picture found after the card took the ring reaches the page", () => {
  forceBpMeta(null);
  publishBpMeta(title("one"));
  refreshBpMeta(title("one", "late.jpg"));
  assert.equal(readBpMeta()?.background, "late.jpg");
});

test("a late picture never replaces another title or a picture already shown", () => {
  forceBpMeta(null);
  publishBpMeta(title("one", "first.jpg"));
  refreshBpMeta(title("one", "second.jpg"));
  refreshBpMeta(title("two", "other.jpg"));
  assert.equal(readBpMeta()?.id, "one");
  assert.equal(readBpMeta()?.background, "first.jpg");
});

test("a title page is still known on the way back from a page without titles", () => {
  const one = { id: "anilist:77", type: "movie", name: "Harbor Lights" } as Meta;
  lockBpMeta(one);
  forceBpMeta(null);
  assert.equal(readBpMeta(), null);
  assert.equal(bpMetaOf("anilist:77"), one);
  assert.equal(bpMetaOf("anilist:78"), null);
  for (let i = 0; i < 40; i++) lockBpMeta({ ...one, id: `tt${i}` });
  assert.equal(bpMetaOf("anilist:77"), null, "only the last ones are kept");
  forceBpMeta(null);
});

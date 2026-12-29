import assert from "node:assert/strict";
import test from "node:test";
import { smallCopy } from "../src/lib/page-light.ts";

test("the smallest copy of a picture is enough for its light", () => {
  assert.equal(smallCopy("https://image.tmdb.org/t/p/original/a.jpg"), "https://image.tmdb.org/t/p/w300/a.jpg");
  assert.equal(smallCopy("https://image.tmdb.org/t/p/h632/a.jpg"), "https://image.tmdb.org/t/p/w300/a.jpg");
  assert.equal(smallCopy("https://images.metahub.space/background/medium/tt1/img"), "https://live.metahub.space/background/medium/tt1/img");
  assert.equal(smallCopy("https://media.kitsu.app/b.jpg"), "https://media.kitsu.app/b.jpg");
});

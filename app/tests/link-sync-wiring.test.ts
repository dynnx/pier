import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const hook = readFileSync(
  new URL("../src/views/big-picture/phone/use-link-sync.ts", import.meta.url),
  "utf8",
);

// The line that sends Continue Watching asks for this only if it is there, so nothing else
// notices when it goes missing (tv-link-sync.test.ts has what it is for).
test("a title taken off a full Continue Watching list is told from one that was pushed out", () => {
  assert.match(hook, /takenOff: takenOffHere\(live\.pid\)/);
});

// What it does is in subling-signout.test.ts.
test("Subling's sign-in of someone who signed out is taken out of the book of keys", () => {
  assert.match(hook, /if \(bookOfAnotherSignIn\(live\.pid\(\)\)\) forgetLine\(book, SUBLING_KEY\)/);
  assert.match(hook, /if \(sublingOfAnother\(items\?\.\[SUBLING_KEY\]\?\.v\)\) delete/);
});

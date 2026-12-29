import assert from "node:assert/strict";
import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { openSealed } from "../src/sealed.js";
import { folder } from "./help.js";

const quiet = { log() {}, warn() {}, error() {} };

test("a list the disk refused is written again without a new change", async (t) => {
  const data = await folder(t);
  const list = await openSealed(data, "list.bin", { items: [] }, quiet, 50);
  // A folder where the file goes: every write fails, also for an administrator.
  await mkdir(join(data, "list.bin", "in-the-way"), { recursive: true });
  list.value.items.push("one");
  await list.save();
  await rename(join(data, "list.bin"), join(data, "away"));
  for (let i = 0; i < 100; i += 1) {
    await new Promise((done) => setTimeout(done, 50));
    const { value } = await openSealed(data, "list.bin", { items: [] }, quiet);
    if (value.items.length) return assert.deepEqual(value.items, ["one"]);
  }
  assert.fail("It was never written again.");
});

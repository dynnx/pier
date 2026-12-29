import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { createCast } from "../src/cast/index.js";
import { createRemote } from "../src/remote.js";
import { openStore } from "../src/store.js";
import { folder, serve } from "./help.js";

const SECRET = "fake-torbox-key-1234567890";

test("values are encrypted on disk and come back after a restart", async (t) => {
  const data = await folder(t);
  const store = await openStore(data);
  await store.write("harbor.keys", SECRET, 0);
  await store.write("harbor.settings", '{"a":1}', 0);
  for (const file of await readdir(join(data, "store"))) {
    const bytes = await readFile(join(data, "store", file));
    assert.ok(!bytes.includes(SECRET) && !bytes.includes("harbor."));
  }
  const again = await openStore(data);
  assert.equal(again.get("harbor.keys").value, SECRET);
  assert.equal(again.rev, 2);
});

test("a write from an old copy is refused and gets the newer value", async (t) => {
  const store = await openStore(await folder(t));
  const one = await store.write("k", "one", 0);
  const two = await store.write("k", "two", one.rev);
  assert.deepEqual(await store.write("k", "late", one.rev), { ok: false, rev: two.rev, value: "two" });
  assert.equal(store.get("k").value, "two");
  // The same text twice is fine.
  assert.equal((await store.write("k", "two", 0)).ok, true);
});

test("removing a name is remembered, so an old browser can't bring it back unseen", async (t) => {
  const data = await folder(t);
  const store = await openStore(data);
  const one = await store.write("k", "one", 0);
  const gone = await store.write("k", null, one.rev);
  assert.deepEqual(await store.write("k", "late", one.rev), { ok: false, rev: gone.rev, value: null });
  assert.deepEqual(Object.keys((await openStore(data)).all()), []);
});

test("many quick writes end with the newest on disk", async (t) => {
  const data = await folder(t);
  const store = await openStore(data);
  const writes = [];
  for (let i = 0; i < 50; i += 1) writes.push(store.write("k", `value ${i}`, i));
  await Promise.all(writes);
  await store.settle();
  assert.equal((await openStore(data)).get("k").value, "value 49");
  assert.equal((await readdir(join(data, "store"))).length, 1);
});

test("a missing key file stops the server instead of starting empty", async (t) => {
  const data = await folder(t);
  await (await openStore(data)).write("k", "v", 0);
  await rm(join(data, "secret.key"));
  await assert.rejects(openStore(data), /missing/);
});

test("two browsers: different names both stay, the same name is a conflict", async (t) => {
  const s = await serve(t);
  await s.enter();
  const write = (from, name, value, base) => s.call("/api/store", { method: "POST", body: { from, writes: [{ name, value, base }] } });
  await Promise.all([write("a", "from-a", "1", 0), write("b", "from-b", "2", 0)]);
  const first = (await write("a", "same", "x", 0)).json.results[0];
  assert.equal(first.ok, true);
  assert.deepEqual((await write("b", "same", "y", 0)).json.results[0], { ok: false, rev: first.rev, value: "x" });
  const { items } = (await s.call("/api/state")).json;
  assert.deepEqual(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, v[1]])), { "from-a": "1", "from-b": "2", same: "x" });
  assert.equal((await s.call("/api/store", { method: "POST", body: { writes: [{ name: "n", value: 5, base: 0 }] } })).json.results[0].error, "Only text can be saved.");
});

test("a save the disk refused is not kept, told to others, or called saved later", async (t) => {
  const data = await folder(t);
  const store = await openStore(data);
  const one = await store.write("k", "one", 0);
  const told = [];
  store.events.on("change", (change) => told.push(change.value));
  // A file where the folder was: every write fails, also for an administrator.
  await rename(join(data, "store"), join(data, "away"));
  await writeFile(join(data, "store"), "");
  await assert.rejects(store.write("k", "two", one.rev));
  await assert.rejects(store.write("new", "x", 0));
  assert.deepEqual(await Promise.allSettled([store.write("k", "three", one.rev), store.write("k", "four", one.rev + 3)]).then((all) => all.map((a) => a.status)), ["rejected", "rejected"]);
  assert.equal(store.get("k").value, "one");
  assert.equal(store.get("new"), null);
  assert.deepEqual(told, []);
  await rm(join(data, "store"));
  await rename(join(data, "away"), join(data, "store"));
  assert.equal((await store.write("k", "two", one.rev)).ok, true);
  assert.deepEqual(told, ["two"]);
  assert.equal((await openStore(data)).get("k").value, "two");
});

test("a saved item the disk can't read stops the server instead of being saved over", async (t) => {
  const data = await folder(t);
  await (await openStore(data)).write("harbor.profiles.v1", "alex", 0);
  const [file] = await readdir(join(data, "store"));
  const path = join(data, "store", file);
  await rename(path, join(data, "away"));
  await mkdir(path);
  await assert.rejects(openStore(data), /can't be read/);
  await rm(path, { recursive: true });
  await rename(join(data, "away"), path);
  assert.equal((await openStore(data)).get("harbor.profiles.v1").value, "alex");
});

test("a damaged item stays beside the one that is saved over it", async (t) => {
  const data = await folder(t);
  const log = { warn() {} };
  await (await openStore(data)).write("k", "one", 0);
  const [file] = await readdir(join(data, "store"));
  for (const text of ["first damage", "second damage"]) {
    await writeFile(join(data, "store", file), text);
    const store = await openStore(data, { log });
    // Until then it stays where it is: with the right key it may be fine.
    assert.equal(await readFile(join(data, "store", file), "utf8"), text);
    await store.write("k", "new", 0);
    assert.equal((await openStore(data)).get("k").value, "new");
  }
  assert.equal(await readFile(join(data, "store", `${file}.damaged`), "utf8"), "first damage");
  assert.equal(await readFile(join(data, "store", `${file}.damaged-2`), "utf8"), "second damage");
});

for (const [name, open] of [
  ["remote.json", (data, log) => createRemote({ config: { data, port: 0, name: "Test" }, log, announce: () => null })],
  ["cast-devices.json", (data, log) => createCast({ config: { data }, media: {}, log, inContainer: true })],
])
  test(`${name}: one that can't be read stops the server, a damaged one is put aside (BUG 683)`, async (t) => {
    const data = await folder(t);
    const log = { warn() {}, error() {}, log() {} };
    const path = join(data, name);
    await mkdir(path);
    await assert.rejects(open(data, log), /can't be read/);
    await rm(path, { recursive: true });
    for (const text of ["first damage", "second damage"]) {
      await writeFile(path, text);
      await open(data, log);
    }
    assert.equal(await readFile(`${path}.damaged`, "utf8"), "first damage");
    assert.equal(await readFile(`${path}.damaged-2`, "utf8"), "second damage");
  });

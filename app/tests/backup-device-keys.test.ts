import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";

const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup.ts");
const { getSecret, setSecret } = await import("../src/lib/secret-store.ts");

const device = (...ids: string[]) => {
  localStorage.clear();
  const profiles = ids.map((id, i) => ({ id, name: id, isPrimary: i === 0, createdAt: i + 1 }));
  localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId: ids[0], profiles }));
};
const A = "p_a1_b2";
const B = "p_c3_d4";
const save = async () => JSON.stringify(await buildBackup());
const restore = async (text: string) => {
  const file = parseBackup(text);
  assert.ok(file.ok);
  await applyBackup(file.backup);
};

const DEVICE_KEYS = {
  "harbor.lastfm.v1.apiKey": "made up 1",
  "harbor.lastfm.v1.apiSecret": "made up 2",
  "harbor.lastfm.v1.sessionKey": "made up 3",
  "harbor.lastfm.v1.username": "made up 4",
  "harbor.sports.api-sports.v1": "made up 5",
};
test("the Last.fm sign-in and the sports key of the device come back (BUG 148)", async () => {
  device(A, B);
  for (const [key, value] of Object.entries(DEVICE_KEYS)) setSecret(key, value);
  const text = await save();
  device(B, A);
  await restore(text);
  for (const [key, value] of Object.entries(DEVICE_KEYS)) assert.equal(getSecret(key), value);
});

test("a Last.fm sign-in and sports key from here are not replaced, nor mixed (BUG 148)", async () => {
  device(A);
  for (const [key, value] of Object.entries(DEVICE_KEYS)) setSecret(key, value);
  const text = await save();
  device(A);
  for (const key of Object.keys(DEVICE_KEYS)) setSecret(key, `own ${key}`);
  await restore(text);
  for (const key of Object.keys(DEVICE_KEYS)) assert.equal(getSecret(key), `own ${key}`);
});

test("a Last.fm key without a sign-in makes room for the file's whole one, not for half of it (BUG 763)", async () => {
  device(A);
  for (const [key, value] of Object.entries(DEVICE_KEYS)) setSecret(key, value);
  const text = await save();
  device(A);
  setSecret("harbor.lastfm.v1.apiKey", "own");
  setSecret("harbor.sports.api-sports.v1", "own");
  await restore(text);
  assert.deepEqual(
    Object.keys(DEVICE_KEYS).map((key) => getSecret(key)),
    ["made up 1", "made up 2", "made up 3", "made up 4", "own"],
  );
});

test("a restore that was stopped halfway brings the rest of the Last.fm sign-in (BUG 148)", async () => {
  device(A);
  for (const [key, value] of Object.entries(DEVICE_KEYS)) setSecret(key, value);
  const text = await save();
  device(A);
  setSecret("harbor.lastfm.v1.apiKey", DEVICE_KEYS["harbor.lastfm.v1.apiKey"]);
  await restore(text);
  for (const [key, value] of Object.entries(DEVICE_KEYS)) assert.equal(getSecret(key), value);
});

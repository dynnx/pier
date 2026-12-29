import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test, { afterEach, mock } from "node:test";
import {
  clearAllNuvioPinCaches,
  getCachedNuvioPinHash,
  rememberNuvioPin,
  verifyNuvioPin,
} from "../src/lib/nuvio/nuvio-profiles";
import { saveNuvioState } from "../src/lib/nuvio/nuvio-client";
import { SHARED_KEY } from "../src/lib/settings/profile-store";

const nuvioIs = async (answer: () => Promise<Response> | Response) => {
  localStorage.clear();
  clearAllNuvioPinCaches();
  localStorage.setItem(SHARED_KEY, JSON.stringify({ accountProvider: "nuvio" }));
  saveNuvioState({
    session: {
      access_token: "token",
      refresh_token: "token",
      expires_at: Date.now() / 1000 + 9000,
      token_type: "bearer",
      user: { id: "acc" },
    },
    profiles: [{ id: "", user_id: "", profile_index: 2, name: "Two", pin_enabled: true }],
    activeProfileIndex: 1,
    lastSyncedAt: null,
  });
  await rememberNuvioPin(2, "1234");
  mock.method(globalThis, "fetch", async (url: unknown) =>
    String(url).includes("verify_profile_pin") ? answer() : Response.json([]),
  );
};
afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});
const says = (unlocked: boolean, more: object = {}) =>
  Response.json([{ unlocked, retry_after_seconds: 0, ...more }]);

test("a PIN that was changed on another device no longer opens the profile here", async () => {
  await nuvioIs(() => says(false));
  assert.equal((await verifyNuvioPin(2, "1234")).unlocked, false);
  assert.equal(getCachedNuvioPinHash(2), null, "the old one is forgotten");
  // Without a connection it stays that way.
  mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  assert.equal((await verifyNuvioPin(2, "1234")).unlocked, false);
});

test("the new PIN opens it, and takes the place of the old one", async () => {
  await nuvioIs(() => says(true));
  const old = getCachedNuvioPinHash(2);
  assert.equal((await verifyNuvioPin(2, "5678")).unlocked, true);
  for (let i = 0; i < 40 && getCachedNuvioPinHash(2) === old; i++)
    await new Promise((done) => setTimeout(done, 25));
  mock.method(globalThis, "fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  assert.equal((await verifyNuvioPin(2, "1234")).unlocked, false);
  assert.equal((await verifyNuvioPin(2, "5678")).unlocked, true);
});

for (const [name, answer] of [
  ["Nuvio can't be reached", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["Nuvio is down", () => new Response("", { status: 503 })],
  ["the sign-in has run out", () => Response.json({ message: "JWT expired" }, { status: 401 })],
] as const)
  test(`the PIN kept here still opens the profile while ${name}`, async () => {
    await nuvioIs(answer);
    assert.equal((await verifyNuvioPin(2, "1111")).unlocked, false);
    assert.equal((await verifyNuvioPin(2, "1234")).unlocked, true);
    assert.ok(getCachedNuvioPinHash(2));
  });

test("nobody waits longer than a few seconds for an answer", async () => {
  await nuvioIs(() => new Promise<Response>(() => {}));
  const from = Date.now();
  assert.equal((await verifyNuvioPin(2, "1234")).unlocked, true);
  assert.ok(Date.now() - from < 6_000);
});

test("having tried too often is no reason to forget the PIN", async () => {
  await nuvioIs(() => says(false, { retry_after_seconds: 30 }));
  const answer = await verifyNuvioPin(2, "1234");
  assert.equal(answer.unlocked, false);
  assert.equal(answer.retry_after_seconds, 30);
  assert.ok(getCachedNuvioPinHash(2));
});

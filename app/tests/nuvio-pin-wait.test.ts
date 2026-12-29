import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach, mock } from "node:test";
import {
  clearAllNuvioPinCaches,
  nuvioPinWait,
  rememberNuvioPin,
  verifyNuvioPin,
} from "../src/lib/nuvio/nuvio-profiles";
import { saveNuvioState } from "../src/lib/nuvio/nuvio-client";
import { SHARED_KEY } from "../src/lib/settings/profile-store";

let running = 0;
let copy = 0;
/** What a new start of Pier says about this profile: only the storage is the same. */
const afterRestart = async (slot = 2, account = "acc") => {
  const pier: typeof import("../src/lib/pin-tries.ts") = await import(
    `../src/lib/pin-tries.ts?again=${(copy += 1)}`
  );
  return pier.triesWait(`nuvio:${account}:${slot}`) / 1000;
};
const signIn = (id: string) =>
  saveNuvioState({
    session: {
      access_token: "token",
      refresh_token: "token",
      expires_at: 4e9,
      token_type: "bearer",
      user: { id },
    },
    profiles: [2, 3].map((slot) => ({
      id: "",
      user_id: "",
      profile_index: slot,
      name: `${slot}`,
      pin_enabled: true,
    })),
    activeProfileIndex: 1,
    lastSyncedAt: null,
  });
const nuvioSays = (answer: () => Response | Promise<Response>) =>
  mock.method(globalThis, "fetch", async (url: unknown) =>
    String(url).includes("verify_profile_pin") ? answer() : Response.json([]),
  );
const offline = () => Promise.reject(new TypeError("Failed to fetch"));
const wrong = async (times: number, slot = 2) => {
  for (let i = 0; i < times; i += 1)
    assert.equal((await verifyNuvioPin(slot, "0000")).unlocked, false);
};

beforeEach(async () => {
  localStorage.clear();
  mock.method(performance, "now", () => running);
  mock.method(console, "error", () => {});
  localStorage.setItem(SHARED_KEY, JSON.stringify({ accountProvider: "nuvio" }));
  signIn("acc");
  await rememberNuvioPin(2, "1234");
});
afterEach(() => mock.restoreAll());

test("wrong PINs of a Nuvio profile still wait after Pier starts again, in the same steps as all others", async () => {
  nuvioSays(offline);
  await wrong(4);
  assert.equal(nuvioPinWait(2), 0);
  for (const seconds of [30, 60, 120, 300, 900, 900]) {
    await wrong(1);
    assert.equal(nuvioPinWait(2), seconds * 1000);
    assert.ok(Math.abs((await afterRestart()) - seconds) < 2);
    assert.equal((await verifyNuvioPin(2, "1234")).unlocked, false, "not even the right one");
    running += seconds * 1000;
  }
  assert.equal((await verifyNuvioPin(2, "1234")).unlocked, true);
  await wrong(4);
  assert.equal(nuvioPinWait(2), 0, "the right PIN starts the count again");
});

test("a longer wait that Nuvio asks for is kept over a restart too", async () => {
  nuvioSays(() => Response.json([{ unlocked: false, retry_after_seconds: 600 }]));
  await wrong(1);
  assert.equal(nuvioPinWait(2), 600_000);
  assert.ok((await afterRestart()) > 598);
});

test("each profile and each account has its own count, and signing out forgets none", async () => {
  nuvioSays(offline);
  await wrong(5);
  assert.equal(nuvioPinWait(3), 0);
  clearAllNuvioPinCaches();
  signIn("other");
  assert.equal(nuvioPinWait(2), 0);
  signIn("acc");
  assert.equal(nuvioPinWait(2), 30_000);
});

test("a try counts for nobody when the account changed while Nuvio was asked", async () => {
  nuvioSays(offline);
  await wrong(4);
  nuvioSays(() => {
    signIn("other");
    return Response.json([{ unlocked: false }]);
  });
  await wrong(1);
  signIn("acc");
  assert.equal(nuvioPinWait(2), 0);
});

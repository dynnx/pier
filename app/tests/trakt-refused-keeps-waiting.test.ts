// Trakt ends a connection by itself. What was watched and not yet sent waits for the same
// account; anyone else, or a sign-out by hand, never gets it.
import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { TraktSession } from "../src/lib/trakt/types.ts";

(globalThis as { window?: unknown }).window ??= globalThis;
const { getSession, setSession } = await import("../src/lib/trakt/session.ts");
const { traktRequest } = await import("../src/lib/trakt/client.ts");
const { beginPendingStop, flushPendingStops, listPendingStops } = await import(
  "../src/lib/trakt/pending-sync.ts"
);

let key = 0;
const signIn = (username: string | null): TraktSession => ({
  accessToken: `key-${++key}`,
  refreshToken: `renew-${key}`,
  createdAt: Math.floor(Date.now() / 1000),
  expiresIn: 9_000_000,
  username,
});
const waiting = () => listPendingStops().map((p) => p.metaId);

/** A film is finished, Trakt refuses the key and then its renewal. */
async function refused(username: string | null) {
  setSession(null);
  setSession(signIn(username));
  const settle = beginPendingStop("tt1", undefined, 100);
  globalThis.fetch = (async () => new Response("", { status: 401 })) as typeof fetch;
  await traktRequest("/scrobble/stop", { method: "POST", body: {} }).catch(() => {});
  settle("failed");
  assert.equal(getSession(), null);
}

test("the same account sends it after signing in again (BUG 492)", async () => {
  await refused("Ada");
  assert.deepEqual(waiting(), ["tt1"]);
  setSession(signIn("Ada"));
  const sent: string[] = [];
  await flushPendingStops({
    hasSession: () => true,
    resolveTarget: (id) => ({ kind: "movie", ids: { imdb: id } }),
    commit: async (_target, id) => (sent.push(id), "recorded"),
  });
  assert.deepEqual(sent, ["tt1"]);
  assert.deepEqual(waiting(), []);
});

for (const next of ["Ben", null])
  test(`another account does not get it (${next ?? "no name"})`, async () => {
    await refused("Ada");
    setSession(signIn(next));
    assert.deepEqual(waiting(), []);
    setSession(null, true);
    setSession(signIn("Ada"));
    assert.deepEqual(waiting(), []);
  });

test("an account without a name keeps nothing", async () => {
  await refused(null);
  assert.deepEqual(waiting(), []);
});

test("signing out by hand empties it, also after a refusal in between", async () => {
  await refused("Ada");
  setSession(signIn("Ada"));
  assert.deepEqual(waiting(), ["tt1"]);
  setSession(null);
  assert.deepEqual(waiting(), []);
  setSession(signIn("Ada"));
  assert.deepEqual(waiting(), []);
});

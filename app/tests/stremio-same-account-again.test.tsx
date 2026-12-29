import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, twoPeople, wait } from "./helpers/two-people.tsx";

const { AuthProvider, useAuth } = await import("../src/lib/auth.tsx");
const { writeStremioSession } = await import("../src/lib/stremio-session.ts");
const { addToWatchlist, readLocalEntries } = await import("../src/lib/watchlist.ts");
const { readResumeMs, saveResumeMs } = await import("../src/lib/resume.ts");

/** A pretend Stremio. Which account each key belongs to, and whether it can be reached. */
const ACCOUNTS: Record<string, string> = {
  "old-key": "acc1",
  "new-key": "acc1",
  "other-key": "acc2",
};
let isDown = false;
globalThis.fetch = window.fetch = async (_url, init) => {
  if (isDown) throw new TypeError("offline");
  const { authKey } = JSON.parse(String(init?.body ?? "{}"));
  return Response.json({ result: { _id: ACCOUNTS[authKey], email: "" } });
};

let auth: ReturnType<typeof useAuth>;
function Look() {
  auth = useAuth();
  return null;
}

/** Alex's profile, signed in with `id` as the account, with a film and a place of its own. */
async function start(id: string | null) {
  isDown = false;
  twoPeople("Pier");
  if (id)
    writeStremioSession(
      "alex",
      JSON.stringify({ authKey: "old-key", user: { _id: id, email: "" } }),
    );
  const close = await mount(
    <AuthProvider>
      <Look />
    </AuthProvider>,
  );
  assert.equal(now.activeProfile?.id, "alex");
  addToWatchlist({ id: "tt0000596", type: "movie", name: "Only here" });
  saveResumeMs("tt0000596", 600);
  return close;
}
const left = () => [readLocalEntries().length, readResumeMs("tt0000596")];

test("signing in again while Stremio can't be reached keeps the lists and the old sign-in", async () => {
  const close = await start("acc1");
  try {
    isDown = true;
    await act(async () => {
      await assert.rejects(auth.signInWithKey("new-key"), /Could not reach Stremio/);
    });
    await wait();
    assert.deepEqual(left(), [1, 600]);
    assert.equal(auth.authKey, "old-key");
    isDown = false;
    await act(() => auth.signInWithKey("new-key"));
    await wait();
    assert.deepEqual(left(), [1, 600]);
    assert.equal(auth.authKey, "new-key");
  } finally {
    await close();
  }
});

test("a sign-in that never got its account's id keeps the lists when it gets one", async () => {
  const close = await start("stremio:old-key");
  try {
    await act(() => auth.signInWithKey("new-key"));
    await wait();
    assert.deepEqual(left(), [1, 600]);
    assert.equal(auth.user?._id, "acc1");
  } finally {
    await close();
  }
});

test("a first sign-in goes on without an answer", async () => {
  const close = await start(null);
  try {
    isDown = true;
    await act(() => auth.signInWithKey("new-key"));
    await wait();
    assert.equal(auth.authKey, "new-key");
    assert.deepEqual(left(), [1, 600]);
  } finally {
    await close();
  }
});

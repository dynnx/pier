// BUG 547, part B: Pier closed in the middle of the round in which locked profiles arrive. The real
// round, with the app's own saving and loading.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, wait } from "./helpers/two-people.tsx";

const { writeFile } = await import("../src/lib/cloud/document.ts");
const { GitHub, ROSTER_FILE } = await import("../src/lib/cloud/github.ts");
const { setWritesLocks } = await import("../src/lib/cloud/locks.ts");
const { emptyRoster, syncRoster } = await import("../src/lib/cloud/roster.ts");
const { forgetRosterBook } = await import("../src/lib/cloud/roster-shelf.ts");
const { cloudRound } = await import("../src/lib/cloud/round.ts");
const { isArrivedLocked } = await import("../src/lib/cloud/arrived.ts");
const { pinIsElsewhere } = await import("../src/lib/pin-needed.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");

const plain = { avatar: null, color: "#60a5fa", hideContent: null, lockedTabs: null, createdAt: 1 };
const kid = { age: 7, curfewMinutes: null, parentPinHash: null };
let ids = 0;
let at = Date.now();

/** What the phone, which has both PINs, put on GitHub. */
function fromThePhone() {
  const people = [
    { ...plain, id: "a", name: "Alex", isPrimary: true, kid: null, passwordHash: "one" },
    { ...plain, id: "k", name: "Kim", isPrimary: false, kid: null, passwordHash: "two" },
    { ...plain, id: "s", name: "Sam", isPrimary: false, kid, passwordHash: null },
  ];
  const book = emptyRoster();
  const opts = { now: (at += 1000), activeId: "a", newId: () => `shared${++ids}` };
  const file = syncRoster(book, people, {}, opts).news;
  return { ...file, ...syncRoster(book, people, file, { ...opts, now: (at += 1000) }).news };
}

/** Just enough of GitHub: one file, kept as it is written. */
function pretendGitHub() {
  let content = writeFile({ rest: {}, items: fromThePhone() });
  let n = 1;
  return new GitHub(async (url, init = {}) => {
    if (init.method === "PATCH") {
      content = JSON.parse(String(init.body)).files[ROSTER_FILE]?.content ?? content;
      n++;
    }
    const files = { [ROSTER_FILE]: { filename: ROSTER_FILE, content, truncated: false } };
    const gist = { id: "abc", updated_at: String(n), files };
    return Response.json(/\/gists\?/.test(url) ? [gist] : gist);
  });
}

const storage = window.Storage.prototype;
const real = storage.setItem;
/** From the writing of the profiles on nothing reaches the disk any more, itself still does or not. */
function closeAt(when: "before" | "after"): void {
  let closed = false;
  storage.setItem = function (key, value) {
    if (key === PROFILES_KEY && when === "before") closed = true;
    if (!closed) real.call(this, key, value);
    if (key === PROFILES_KEY) closed = true;
  };
}

const named = (name: string) => now.profiles.find((one) => one.name === name)!;
async function start() {
  const close = await mount(null);
  await wait(30);
  return close;
}
const round = (github: InstanceType<typeof GitHub>) =>
  act(async () => {
    await cloudRound({
      github,
      token: "t",
      gist: "abc",
      onGist: () => {},
      profile: null,
      activeId: () => now.activeId,
      now: () => (at += 1000),
      newId: () => `n${++ids}`,
      device: "Mac",
      wanted: () => true,
    });
  });

for (const when of [null, "before", "after"] as const)
  test(`locked profiles arrive, ${when ? `closed ${when} they are written` : "not closed"}`, async () => {
    setWritesLocks(true);
    localStorage.clear();
    let close = await start();
    const first = now.profiles[0].id;
    try {
      const github = pretendGitHub();
      if (when) closeAt(when);
      await round(github);
      await wait(30);
      await close();
      storage.setItem = real;
      close = await start();
      if (when !== "before") {
        assert.ok(pinIsElsewhere(named("Kim")));
        assert.ok(isArrivedLocked(named("Sam")), "the child is kept in from the start");
      }
      for (let i = 0; i < 2; i++) await round(github);
      await wait(30);
      assert.equal(now.profiles.length, 3);
      assert.equal(named("Alex").id, first);
      assert.ok(pinIsElsewhere(named("Alex")));
      assert.ok(pinIsElsewhere(named("Kim")));
      assert.ok(isArrivedLocked(named("Sam")));

      // Only who used this device before the sync gets in again by signing out.
      await act(async () => forgetRosterBook());
      await wait(30);
      await close();
      close = await start();
      assert.ok(!named("Alex").passwordHash);
      assert.ok(pinIsElsewhere(named("Kim")));
      assert.ok(isArrivedLocked(named("Sam")));
    } finally {
      storage.setItem = real;
      setWritesLocks(false);
      await close();
    }
  });

// Thumbs, "Not interested", Skip and the taste built from them belong to one person.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./_localstorage-stub.ts";

const roster = (activeId: string, extra: object[] = []) =>
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId,
      profiles: [
        { id: "p_main_one", isPrimary: true, createdAt: 1 },
        { id: "p_kid_two", createdAt: 2 },
        ...extra,
      ],
    }),
  );
let copy = 0;
/** Fresh copies of the modules, as after a restart. */
const start = async () => {
  const n = ++copy;
  const [votes, queue, taste] = await Promise.all([
    import(`../src/lib/feed/preferences.ts?start=${n}`),
    import(`../src/lib/feed/skipped.ts?start=${n}`),
    import(`../src/lib/discover/store.ts?start=${n}`),
  ]);
  return { votes, queue, taste };
};
const ids = (taste: { getStore: () => { events: { id: string }[] } }) =>
  taste.getStore().events.map((event) => event.id);

beforeEach(() => localStorage.clear());

test("one profile's thumbs, Not interested and Skip leave another profile alone", async () => {
  roster("p_main_one");
  const { votes, queue, taste } = await start();
  votes.setVote("tt1", "down");
  queue.blockQueueItem("tt2");
  queue.snoozeQueueItem("tt3");
  taste.trackEvent("tt1", "vote_down");

  roster("p_kid_two");
  assert.equal(votes.getVote("tt1"), null);
  assert.equal(queue.isQueueItemHidden("tt2"), false);
  assert.equal(queue.isQueueItemHidden("tt3"), false);
  assert.deepEqual(ids(taste), []);
  votes.setVote("tt9", "up");
  taste.trackEvent("tt9", "vote_up");

  roster("p_main_one");
  assert.equal(votes.getVote("tt1"), "down");
  assert.equal(votes.getVote("tt9"), null);
  assert.equal(queue.isQueueItemHidden("tt2"), true);
  assert.equal(queue.isQueueItemHidden("tt3"), true);
  assert.deepEqual(ids(taste), ["tt1"], "kept at the switch, before the five seconds were over");

  const again = await start();
  assert.equal(again.votes.getVote("tt1"), "down");
  roster("p_kid_two");
  assert.equal(again.votes.getVote("tt9"), "up");
});

test("nobody loses the thumbs everyone shared, and a profile made later starts empty", async () => {
  const event = { id: "tt1", kind: "vote_up", ts: 5 };
  const shared = JSON.stringify({ votes: { tt1: { vote: "up", ts: 5 } }, updatedAt: 5 });
  localStorage.setItem("harbor.feed-prefs.v2", shared);
  localStorage.setItem("harbor.feed.blocked", '["tt2"]');
  localStorage.setItem("harbor.feed.skipped", JSON.stringify({ tt3: Date.now() + 60_000 }));
  localStorage.setItem("harbor.discover.v1", JSON.stringify({ events: [event] }));
  roster("p_main_one");
  const { votes, queue, taste } = await start();
  for (const id of ["p_main_one", "p_kid_two"]) {
    roster(id);
    assert.equal(votes.getVote("tt1"), "up", id);
    assert.equal(queue.isQueueItemHidden("tt2"), true, id);
    assert.equal(queue.isQueueItemHidden("tt3"), true, id);
    assert.deepEqual(ids(taste), ["tt1"], id);
  }
  votes.setVote("tt1", null);
  roster("p_main_one");
  assert.equal(votes.getVote("tt1"), "up", "taking a thumb back is for one person too");

  roster("p_new_three", [{ id: "p_new_three", createdAt: Date.now() + 1000 }]);
  assert.equal(votes.getVote("tt1"), null);
  assert.equal(queue.isQueueItemHidden("tt2"), false);
  assert.deepEqual(ids(taste), []);
  assert.equal(localStorage.getItem("harbor.feed-prefs.v2"), shared, "the old list stays");
});

test("thumbs given before there were profiles go to the main profile, cleared taste stays cleared", async () => {
  const { votes, taste } = await start();
  votes.setVote("tt1", "up");
  taste.trackEvent("tt1", "vote_up");
  roster("p_main_one");
  assert.equal(votes.getVote("tt1"), "up");
  assert.deepEqual(ids(taste), ["tt1"]);
  taste.clearStore();
  assert.deepEqual(ids((await start()).taste), []);
});

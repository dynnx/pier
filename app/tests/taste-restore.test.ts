// Restoring the lists of taste-per-profile.test.ts, also from before everyone had their own.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./_localstorage-stub.ts";

const { applyBackup, buildBackup, buildPhoneBackup, parseBackup } =
  await import("../src/lib/backup");
const { restoreMissing } = await import("../src/lib/restore-missing");
type Made = Awaited<ReturnType<typeof buildBackup>>;

const SPLIT = "harbor.taste.split-at.v1";
const ALEX = { id: "p_alex_a1", name: "Alex", isPrimary: true, createdAt: 1 };
const ROBIN = { id: "p_robin_b2", name: "Robin", createdAt: 2 };
const LATER = { id: "p_later_c3", name: "Later", createdAt: 5000 };
const people = (activeId: string, ...more: object[]) =>
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId, profiles: [ALEX, ROBIN, ...more] }),
  );

let copy = 0;
/** Fresh copies of the modules, as after a restart. */
const start = async () => {
  const n = ++copy;
  const [votes, queue, taste] = await Promise.all([
    import(`../src/lib/feed/preferences.ts?restore=${n}`),
    import(`../src/lib/feed/skipped.ts?restore=${n}`),
    import(`../src/lib/discover/store.ts?restore=${n}`),
  ]);
  return { votes, queue, taste };
};
const read = (made: Made): Made => {
  const parsed = parseBackup(JSON.stringify(made));
  assert.ok(parsed.ok);
  return parsed.backup;
};
const shared = () => {
  localStorage.setItem(
    "harbor.feed-prefs.v2",
    JSON.stringify({ votes: { tt5: { vote: "up", ts: 5 } }, updatedAt: 5 }),
  );
  localStorage.setItem("harbor.feed.blocked", '["tt6"]');
  localStorage.setItem("harbor.feed.skipped", JSON.stringify({ tt7: Date.now() + 60_000 }));
  localStorage.setItem(
    "harbor.discover.v1",
    JSON.stringify({ events: [{ id: "tt8", kind: "vote_up", ts: 5 }] }),
  );
};
/** A file of the version with one list for everybody. */
const oldFile = async (...more: object[]) => {
  people(ALEX.id, ...more);
  shared();
  const file = read(await buildBackup());
  delete file.data[SPLIT];
  localStorage.clear();
  return file;
};
/** Everything of the file, or nothing of it. */
const has = async (all: boolean, who: string) => {
  const { votes, queue, taste } = await start();
  assert.equal(votes.getVote("tt5"), all ? "up" : null, `${who}: thumb`);
  assert.equal(queue.isQueueItemHidden("tt6"), all, `${who}: Not interested`);
  assert.equal(queue.isQueueItemHidden("tt7"), all, `${who}: Skip`);
  const ids = taste.getStore().events.map((event: { id: string }) => event.id);
  assert.equal(ids.includes("tt8"), all, `${who}: taste`);
};
const ownChanges = async () => {
  const { votes, queue, taste } = await start();
  votes.setVote("tt1", "up");
  queue.blockQueueItem("tt2");
  queue.snoozeQueueItem("tt3");
  taste.trackEvent("tt4", "vote_up");
  taste.clearStore();
};

beforeEach(() => localStorage.clear());

test("an old backup comes back for people who have made their own lists since", async () => {
  const file = await oldFile();
  for (const { id } of [ALEX, ROBIN]) {
    people(id);
    await ownChanges();
  }
  await applyBackup(file);
  for (const { id, name } of [ALEX, ROBIN]) {
    people(id);
    await has(true, name);
  }
});

test("someone made in the old version after this device was updated keeps the shared list", async () => {
  const file = await oldFile(LATER);
  localStorage.setItem(SPLIT, "1000");
  await applyBackup(file);
  people(LATER.id, LATER);
  await has(true, LATER.name);
});

for (const [name, build] of [
  ["full", () => buildBackup()],
  ["people and Discover only", () => buildBackup(["profiles", "feedDiscover"])],
  ["phone", () => buildPhoneBackup()],
] as const)
  test(`a new backup (${name}) gives someone made after the split nothing of the others`, async () => {
    localStorage.setItem(SPLIT, "1000");
    people(ALEX.id, LATER);
    shared();
    const file = read(await build());
    assert.equal(file.data[SPLIT], "1000");
    localStorage.clear();
    people(LATER.id, LATER);
    await start();
    await applyBackup(file);
    people(LATER.id, LATER);
    await has(false, LATER.name);
    people(ALEX.id, LATER);
    await has(true, ALEX.name);
  });

test("a list of one's own in the file wins over the shared one", async () => {
  people(ALEX.id);
  shared();
  (await start()).votes.setVote("tt5", null);
  const file = read(await buildBackup());
  (await start()).votes.setVote("tt5", "down");
  await applyBackup(file);
  assert.equal((await start()).votes.getVote("tt5"), null);
  people(ROBIN.id);
  await has(true, ROBIN.name);
});

test("Nuvio's people get an old backup too, with the people in it or without", async () => {
  for (const without of [false, true]) {
    const file = await oldFile();
    if (without) delete file.data["harbor.profiles.v1"];
    people(ALEX.id);
    localStorage.setItem("harbor.account-provider", "nuvio");
    localStorage.setItem("harbor.nuvio.state.v1", JSON.stringify({ activeProfileIndex: 2 }));
    await ownChanges();
    await applyBackup(file);
    await has(true, `Nuvio, ${without ? "without" : "with"} the people`);
    localStorage.clear();
  }
});

test("someone made here after the backup keeps the thumbs of their own", async () => {
  const file = await oldFile();
  people(LATER.id, LATER);
  await ownChanges();
  await applyBackup(file);
  people(LATER.id, LATER);
  const { votes, queue } = await start();
  assert.equal(votes.getVote("tt1"), "up");
  assert.equal(votes.getVote("tt5"), null);
  assert.equal(queue.isQueueItemHidden("tt2"), true);
});

// What someone sees, asked of the stores themselves, and a list with one title in each of them.
const lists = (id: string) => ({
  "harbor.feed-prefs.v2": JSON.stringify({ votes: { [id]: { vote: "up", ts: 5 } }, updatedAt: 5 }),
  "harbor.feed.blocked": JSON.stringify([id]),
  "harbor.feed.skipped": JSON.stringify({ [id]: Date.now() + 60_000 }),
  "harbor.discover.v1": JSON.stringify({ events: [{ id, kind: "vote_up", ts: 5 }] }),
});
const keep = (id: string, owner = "") => {
  for (const [base, text] of Object.entries(lists(id))) localStorage.setItem(base + owner, text);
};
const sees = async (id: string) => {
  const { votes, queue, taste } = await start();
  const events = taste.getStore().events as { id: string }[];
  return [
    votes.getVote(id) === "up",
    queue.isQueueItemHidden(id),
    events.some((event) => event.id === id),
  ];
};
const ALL = [true, true, true];
const NONE = [false, false, false];
const HIDDEN_ONLY = [false, true, false];
const made = async (split: string | null, parts?: Parameters<typeof buildBackup>[0]) => {
  if (split) localStorage.setItem(SPLIT, split);
  const file = read(await buildBackup(parts));
  if (!split) delete file.data[SPLIT];
  localStorage.clear();
  return file;
};

test("the day of the split in the file does not become the one of this device", async () => {
  people(ALEX.id, LATER);
  keep("tt-file");
  const file = await made("9000");
  people(ALEX.id, LATER);
  keep("tt-here");
  localStorage.setItem(SPLIT, "1000");
  const newer = { id: "p_newer_d4", name: "Newer", createdAt: 6000 };
  people(ALEX.id, LATER, newer);
  await applyBackup(file);
  assert.equal(localStorage.getItem(SPLIT), "1000");
  people(newer.id, LATER, newer);
  assert.deepEqual([await sees("tt-file"), await sees("tt-here")], [NONE, NONE]);
  people(LATER.id, LATER, newer);
  assert.deepEqual([await sees("tt-file"), await sees("tt-here")], [ALL, NONE]);
});

test("someone only here goes on from the shared list of this device", async () => {
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: ALEX.id, profiles: [ALEX] }),
  );
  keep("tt-file");
  const file = await made("1000");
  people(ROBIN.id);
  keep("tt-here");
  localStorage.setItem(SPLIT, "1000");
  await applyBackup(file);
  people(ROBIN.id);
  assert.deepEqual([await sees("tt-file"), await sees("tt-here")], [NONE, ALL]);
  people(ALEX.id);
  assert.deepEqual([await sees("tt-file"), await sees("tt-here")], [ALL, HIDDEN_ONLY]);
});

test("an own list in the file shows nothing again that is Not interested here", async () => {
  people(ALEX.id);
  keep("tt-file", `.${ROBIN.id}`);
  const file = await made("1000");
  people(ALEX.id);
  keep("tt-here");
  localStorage.setItem(SPLIT, "1000");
  await applyBackup(file);
  await applyBackup(file);
  people(ROBIN.id);
  assert.deepEqual([await sees("tt-file"), await sees("tt-here")], [ALL, HIDDEN_ONLY]);
});

test("someone new who had nothing in the file starts with nothing", async () => {
  people(ALEX.id);
  keep("tt-file", `.${ALEX.id}`);
  const file = await made("1000");
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: ALEX.id, profiles: [ALEX] }),
  );
  keep("tt-here");
  localStorage.setItem(SPLIT, "1000");
  await applyBackup(file);
  people(ROBIN.id);
  assert.deepEqual([await sees("tt-file"), await sees("tt-here")], [NONE, NONE]);
  const { votes, queue, taste } = await start();
  votes.setVote("tt1", "up");
  queue.blockQueueItem("tt1");
  taste.trackEvent("tt1", "vote_up");
  assert.equal(votes.getVote("tt1"), "up");
  assert.equal(queue.isQueueItemHidden("tt1"), true);
});

test("a file with only Discover gives the shared list to all who had it", async () => {
  people(ALEX.id, LATER);
  keep("tt-file");
  const file = await made("1000", ["feedDiscover"]);
  assert.equal(file.data["harbor.profiles.v1"], undefined);
  people(LATER.id, LATER);
  keep("tt-own", `.${LATER.id}`);
  localStorage.setItem(SPLIT, "1000");
  await applyBackup(file);
  for (const { id } of [ALEX, ROBIN]) {
    people(id, LATER);
    assert.deepEqual(await sees("tt-file"), ALL);
  }
  people(LATER.id, LATER);
  assert.deepEqual([await sees("tt-file"), await sees("tt-own")], [NONE, ALL]);
});

test("a file with only Discover gives nothing to someone who was not there", async () => {
  people(ALEX.id);
  keep("tt-file");
  const file = await made("9000", ["feedDiscover"]);
  assert.deepEqual(
    file.people?.map(({ id }) => id),
    [ALEX.id, ROBIN.id],
  );
  people(LATER.id, LATER);
  keep("tt-own", `.${LATER.id}`);
  localStorage.setItem(SPLIT, "9000");
  await applyBackup(file);
  assert.deepEqual([await sees("tt-file"), await sees("tt-own")], [NONE, ALL]);
  people(ROBIN.id, LATER);
  assert.deepEqual(await sees("tt-file"), ALL);
});

test("an older file with only Discover adds to what everybody has, and says what it can't", async () => {
  people(ALEX.id);
  keep("tt-file");
  const { people: _, ...file } = await made(null, ["feedDiscover"]);
  people(LATER.id, LATER);
  keep("tt-own", `.${LATER.id}`);
  keep("tt-own", `.${ROBIN.id}`);
  keep("tt-here");
  localStorage.setItem(SPLIT, "1000");
  for (let time = 0; time < 2; time++) assert.deepEqual(await applyBackup(file), ["taste"]);
  assert.equal(
    restoreMissing(["taste"], (text, vars) => text.replace("{parts}", vars?.parts ?? "")),
    "The backup is restored, but this could not be put back: what Pier learned about your taste.",
  );
  assert.deepEqual([await sees("tt-file"), await sees("tt-own")], [NONE, ALL]);
  people(ROBIN.id, LATER);
  assert.deepEqual([await sees("tt-file"), await sees("tt-own")], [[true, true, false], ALL]);
  people(ALEX.id, LATER);
  assert.deepEqual([await sees("tt-file"), await sees("tt-here")], [ALL, ALL]);
});

const other = (id: string, kid?: object) =>
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: id, profiles: [{ ...ALEX, id, kid }] }),
  );

for (const owner of ["", ".p_other_x1"])
  test(`a file with only ${owner ? "own" : "shared"} lists is added to who is open on another device`, async () => {
    other("p_other_x1");
    keep("tt-file", owner);
    const file = await made("9000", ["feedDiscover"]);
    people(ROBIN.id);
    assert.deepEqual(await applyBackup(structuredClone(file)), []);
    assert.deepEqual(await sees("tt-file"), ALL);
    people(ALEX.id);
    assert.deepEqual(await sees("tt-file"), NONE);

    localStorage.clear();
    people(ROBIN.id);
    keep("tt-own", `.${ROBIN.id}`);
    localStorage.setItem(SPLIT, "1000");
    assert.deepEqual(await applyBackup(file), []);
    assert.deepEqual([await sees("tt-file"), await sees("tt-own")], [ALL, ALL]);
  });

test("a child gets the lists of a child, and not those of a grown-up who isn't here", async () => {
  for (const kid of [undefined, { age: 7 }]) {
    localStorage.clear();
    other("p_other_x1", kid);
    keep("tt-file");
    const file = await made("9000", ["feedDiscover"]);
    localStorage.setItem(
      "harbor.profiles.v1",
      JSON.stringify({ activeId: ROBIN.id, profiles: [ALEX, { ...ROBIN, kid: { age: 7 } }] }),
    );
    keep("tt-own", `.${ROBIN.id}`);
    assert.deepEqual(await applyBackup(file), kid ? [] : ["lists", "taste"]);
    assert.deepEqual([await sees("tt-file"), await sees("tt-own")], [kid ? ALL : NONE, ALL]);
  }
});

test("a shared list comes back for who is open too, over the list of their own", async () => {
  people(ALEX.id, LATER);
  keep("tt-file");
  const file = await made("9000", ["feedDiscover"]);
  people(LATER.id, LATER);
  keep("tt-own", `.${LATER.id}`);
  localStorage.setItem(SPLIT, "1000");
  await applyBackup(file);
  assert.deepEqual([await sees("tt-file"), await sees("tt-own")], [ALL, HIDDEN_ONLY]);
});

test("a shared list comes back when only others in the file have lists of their own", async () => {
  const more = [LATER, { ...LATER, id: "p_newer_d4", name: "Newer" }];
  people(ALEX.id, ...more);
  keep("tt-file");
  for (const { id } of more) keep("tt-theirs", `.${id}`);
  const file = await made("9000", ["feedDiscover"]);
  people(ROBIN.id);
  keep("tt-own", `.${ROBIN.id}`);
  localStorage.setItem(SPLIT, "1000");
  await applyBackup(file);
  for (const { id } of [ALEX, ROBIN]) {
    people(id);
    assert.deepEqual([await sees("tt-file"), await sees("tt-theirs")], [ALL, NONE]);
  }
});

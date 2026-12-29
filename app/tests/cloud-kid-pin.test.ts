import assert from "node:assert/strict";
import test from "node:test";
import { emptyRoster, readRoster, syncRoster, type RosterBook } from "../src/lib/cloud/roster";
import type { LocalProfileLike } from "../src/lib/profile-sync/types";
import type { SyncItems } from "../src/lib/tv-link/sync";

const HASH = "c4e9a85bb71e9b363bfdd421df7845af0b68cddc1e7d6ccf2044251c7fe5e254";
let now = 1_800_000_000_000;
let ids = 0;

const person = (name: string, kid: LocalProfileLike["kid"] = null): LocalProfileLike => ({
  id: `p${++ids}`,
  name,
  avatar: null,
  color: "#60a5fa",
  isPrimary: !kid,
  kid,
  hideContent: null,
  lockedTabs: null,
  createdAt: 1,
});
const kid = (parentPinHash: string | null) => ({ age: 7, curfewMinutes: null, parentPinHash });

/** Sam's devices, and the one file they share. */
function family() {
  let file: SyncItems = {};
  return {
    file: () => file,
    /** What the file says about Robin's PIN. */
    said: () => (robinIn(file).kid as { pin?: boolean }).pin,
    /** An older version writes the kid's part without the word about the PIN. */
    older: (age: number) => {
      const key = Object.keys(file).find((one) => one !== "profile|main")!;
      file = { ...file, [key]: { at: ++now, v: { ...robinIn(file), kid: { age } } as never } };
    },
    /** The numbers of the devices that say they have a PIN. */
    holders: () =>
      Object.values(
        (robinIn(file).kid as { pins?: Record<string, { on: boolean }> }).pins ?? {},
      ).filter((note) => note.on).length,
    device: (people: LocalProfileLike[]) => {
      let book: RosterBook = emptyRoster();
      const self = {
        people,
        open: people[0].id,
        robin: () => self.people.find((one) => one.name === "Robin")!,
        sync: () => {
          const round = syncRoster(book, self.people, file, {
            now: ++now,
            activeId: self.open,
            newId: () => `n${++ids}`,
          });
          file = { ...file, ...round.news };
          if (round.apply) self.people = round.apply.replaceWith;
          book = readRoster(JSON.stringify(book));
          return Object.keys(round.news).length;
        },
        pin: (hash: string | null) => {
          self.robin().kid = { ...kid(hash), age: self.robin().kid?.age ?? 7 };
        },
        age: (age: number) => {
          self.robin().kid = { ...self.robin().kid!, age };
        },
        waits: () => !!(self.robin().kid?.pinNeeded || self.robin().kid?.pinWanted),
        signOut: () => {
          book = { ...emptyRoster(), me: book.me };
        },
      };
      return self;
    },
  };
}
const robinIn = (file: SyncItems) =>
  Object.values(file).find((item) => (item.v as { name?: string })?.name === "Robin")!.v as Record<
    string,
    unknown
  >;

test("only whether there is a parent PIN goes along, never the PIN or its hash", () => {
  const home = family();
  const one = home.device([person("Sam"), person("Robin", kid(HASH))]);
  one.sync();
  const { pins, ...rest } = robinIn(home.file()).kid as Record<string, object>;
  assert.deepEqual(rest, { age: 7, pin: true });
  assert.deepEqual(
    Object.values(pins).map((note) => Object.keys(note).sort()),
    [["at", "on"]],
  );
  assert.ok(!JSON.stringify(home.file()).includes(HASH.slice(0, 8)));
  const two = home.device([person("Sam")]);
  two.sync();
  assert.equal(two.robin().kid?.pinNeeded, true);
  assert.equal(two.robin().kid?.parentPinHash, null);
  assert.equal(two.sync() + one.sync(), 0, "nothing more to say");
  assert.equal(home.said(), true, "a device that waits for the PIN does not say there is none");
});

test("a kid's profile without a parent PIN opens on the next device as before", () => {
  const home = family();
  home.device([person("Sam"), person("Robin", kid(null))]).sync();
  assert.equal(home.said(), false);
  const two = home.device([person("Sam")]);
  two.sync();
  assert.equal(two.robin().kid?.pinNeeded, false);
});

test("without a word about it, as from an older version, the PIN is asked for", () => {
  const home = family();
  const one = home.device([person("Sam"), person("Robin", kid(null))]);
  one.sync();
  home.older(9);
  const two = home.device([person("Sam")]);
  two.sync();
  assert.equal(two.robin().kid?.pinNeeded, true);
  one.sync();
  assert.equal(one.robin().kid?.age, 9);
  assert.equal(home.said(), undefined, "a device without the PIN can't know about the others");
  one.pin(HASH);
  one.sync();
  assert.equal(home.said(), true);
});

test("a new age keeps the word about the PIN", () => {
  const home = family();
  const one = home.device([person("Sam"), person("Robin", kid(HASH))]);
  one.sync();
  one.robin().kid = { ...kid(HASH), age: 10 };
  one.sync();
  assert.equal((robinIn(home.file()).kid as { age: number }).age, 10);
  assert.equal(home.said(), true);
});

test("a parent PIN set later is asked for on the other device too, not while it is in use", () => {
  const home = family();
  const one = home.device([person("Sam"), person("Robin", kid(null))]);
  one.sync();
  const two = home.device([person("Sam")]);
  two.sync();
  two.open = two.robin().id;
  one.pin(HASH);
  one.sync();
  two.sync();
  assert.ok(!two.robin().kid?.pinNeeded, "Robin is watching");
  assert.equal(two.robin().kid?.pinWanted, true, "a grown-up is asked at the next chance");
  assert.equal(two.sync(), 0);
  assert.equal(two.robin().kid?.pinWanted, true);
  two.open = two.people[0].id;
  two.sync();
  assert.equal(two.robin().kid?.pinNeeded, true);
});

test("a parent PIN taken off on one device is not asked for there again", () => {
  const home = family();
  const one = home.device([person("Sam"), person("Robin", kid(HASH))]);
  one.sync();
  const two = home.device([person("Sam")]);
  two.sync();
  two.pin(HASH);
  two.sync();
  two.pin(null);
  two.sync();
  assert.equal(home.said(), true, "the first device still has it");
  one.sync();
  assert.equal(home.said(), true);
  two.sync();
  assert.ok(!two.robin().kid?.pinNeeded);
  assert.equal(one.sync() + two.sync(), 0, "the two do not go back and forth");
  one.pin(null);
  one.sync();
  assert.equal(home.said(), false);
});

test("two devices that both had the profile: one PIN is enough for yes", () => {
  const home = family();
  home.device([person("Sam"), person("Robin", kid(null))]).sync();
  assert.equal(home.said(), false);
  home.device([person("Sam"), person("Robin", kid(HASH))]).sync();
  assert.equal(home.said(), true);
});

test("a damaged kid's part never makes a grown-up of a child", () => {
  for (const broken of [true, "7", 5, []]) {
    const home = family();
    const one = home.device([person("Sam"), person("Robin", kid(HASH))]);
    one.sync();
    robinIn(home.file()).kid = broken;
    const two = home.device([person("Sam")]);
    two.sync();
    assert.equal(two.robin().kid?.pinNeeded, true, JSON.stringify(broken));
  }
});

test("a parent PIN taken off elsewhere ends the wait for one here (BUG 74)", () => {
  for (const open of ["Robin", "Sam"]) {
    const home = family();
    const one = home.device([person("Sam"), person("Robin", kid(null))]);
    one.sync();
    const two = home.device([person("Sam")]);
    two.sync();
    two.open = two.people.find((who) => who.name === open)!.id;
    one.pin(HASH);
    one.sync();
    two.sync();
    const waits = () => !!(two.robin().kid?.pinNeeded || two.robin().kid?.pinWanted);
    assert.ok(waits(), `${open} is open`);
    one.pin(null);
    one.sync();
    two.sync();
    assert.ok(!waits(), `${open} is open`);
    assert.equal(two.robin().kid?.age, 7);
    assert.equal(one.sync() + two.sync(), 0);
    one.pin(HASH);
    one.sync();
    two.sync();
    assert.ok(waits(), "a new PIN is waited for again");
  }
});

test("a wait goes on while nobody says that the PIN is gone", () => {
  const home = family();
  home.device([person("Sam"), person("Robin", kid(HASH))]).sync();
  const two = home.device([person("Sam")]);
  two.sync();
  home.older(7);
  two.sync();
  assert.equal(home.said(), true, "the older version left the word out, but it was heard before");
  assert.equal(two.robin().kid?.pinNeeded, true);
});

test("a new age from elsewhere doesn't end the wait, not even for one round", () => {
  for (const open of ["Robin", "Sam"]) {
    const home = family();
    const one = home.device([person("Sam"), person("Robin", kid(null))]);
    one.sync();
    const two = home.device([person("Sam")]);
    two.sync();
    two.open = two.people.find((who) => who.name === open)!.id;
    one.pin(HASH);
    one.sync();
    two.sync();
    one.age(12);
    one.sync();
    two.sync();
    assert.equal(two.robin().kid?.age, 12);
    assert.ok(two.waits(), `${open} is open`);
  }
});

const DAY = 86_400_000;

/** Three devices with Robin on them; nobody has a PIN yet. */
function three() {
  const home = family();
  const one = home.device([person("Sam"), person("Robin", kid(null))]);
  one.sync();
  const [two, last] = [0, 1].map(() => {
    const device = home.device([person("Sam")]);
    device.sync();
    return device;
  });
  return { home, one, two, last };
}

test("another change doesn't bring back a PIN that was taken off (BUG 96)", () => {
  const { home, one, two, last } = three();
  one.pin(HASH);
  one.sync();
  two.sync();
  last.sync();
  one.pin(null);
  one.sync();
  two.age(11);
  two.sync();
  assert.equal(home.said(), false);
  assert.ok(!two.waits());
  last.sync();
  one.sync();
  assert.ok(!last.waits());
  assert.equal(one.robin().kid?.age, 11);
  assert.equal(one.sync() + two.sync() + last.sync(), 0);
});

test("the PIN is asked for as long as one device has it (BUG 97)", () => {
  const { home, one, two, last } = three();
  one.pin(HASH);
  last.pin(HASH);
  one.sync();
  last.sync();
  one.sync();
  two.sync();
  one.pin(null);
  one.sync();
  two.sync();
  assert.ok(two.waits(), "the last device has not even heard of it");
  last.sync();
  now += 90 * DAY;
  one.sync();
  two.sync();
  assert.ok(two.waits(), "it said so again");
  assert.equal(home.holders(), 1);
  last.pin(null);
  last.sync();
  two.sync();
  assert.ok(!two.waits());
});

test("nobody waits for good for the PIN of a device that is gone (BUG 97)", () => {
  const { home, one, two, last } = three();
  one.pin(HASH);
  last.pin(HASH);
  one.sync();
  last.sync();
  two.sync();
  now += 400 * DAY;
  one.sync();
  two.sync();
  assert.ok(two.waits(), "nobody took a PIN off, so silence means nothing");
  one.pin(null);
  one.sync();
  now += 29 * DAY;
  two.sync();
  assert.ok(two.waits());
  now += 2 * DAY;
  two.sync();
  assert.ok(!two.waits());
  assert.equal(home.said(), false);
  // It was only away for long.
  last.sync();
  two.sync();
  assert.ok(two.waits());
});

test("within the 30 days a grown-up can end the asking on the waiting device", () => {
  for (const open of ["Robin", "Sam"]) {
    const { home, one, two, last } = three();
    two.open = two.people.find((who) => who.name === open)!.id;
    one.pin(HASH);
    last.pin(HASH);
    one.sync();
    last.sync();
    two.sync();
    one.pin(null);
    one.sync();
    now += DAY;
    two.sync();
    assert.ok(two.waits(), "the last device may still have its PIN");
    // Any new PIN will do, and it stays that way at every round.
    two.pin(HASH);
    two.sync();
    one.sync();
    two.sync();
    assert.ok(!two.waits());
    assert.equal(two.robin().kid?.parentPinHash, HASH);
    // Taken off again here, it doesn't come back as a question here, whatever the last one says.
    two.pin(null);
    two.sync();
    two.open = two.people.find((who) => who.name !== open)!.id;
    two.sync();
    assert.ok(!two.waits());
    last.sync();
    two.sync();
    assert.ok(!two.waits());
    assert.equal(home.said(), true, "the last one still has it");
  }
});

test("signed out and in again, a device takes back its own word", () => {
  const { home, one, two } = three();
  one.pin(HASH);
  one.sync();
  one.signOut();
  one.sync();
  assert.equal(home.holders(), 1);
  one.signOut();
  one.pin(null);
  one.sync();
  two.sync();
  assert.equal(home.said(), false);
  assert.ok(!two.waits());
});

test("3,000 random families: nobody is stuck and no child is left without the question", () => {
  let seed = 11;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const bad = { stuck: 0, free: 0, busy: 0, early: 0 };
  /** Whether a device had a PIN when it last synced; the others can't know more. */
  const told = new Map<unknown, boolean>();
  for (let run = 0; run < 3000; run++) {
    const { home, one, two, last } = three();
    const all = [one, two, last];
    // A device that took its own PIN off is not asked there again.
    const own = new Set<typeof one>();
    const has = (device: typeof one) => !!device.robin().kid?.parentPinHash;
    for (let step = 0; step < 14; step++) {
      const device = all[Math.floor(random() * 3)];
      const what = random();
      if (what < 0.5) {
        device.sync();
        told.set(device, has(device));
      } else if (what < 0.65) {
        device.pin(HASH);
        own.add(device);
      } else if (what < 0.8) {
        if (has(device)) device.pin(null);
      } else if (what < 0.9) device.age(3 + Math.floor(random() * 12));
      else device.open = device.people[Math.floor(random() * 2)].id;
      const waited = all.map((each) => each.waits());
      const turn = all[Math.floor(random() * 3)];
      turn.sync();
      const at = all.indexOf(turn);
      if (
        waited[at] &&
        !turn.waits() &&
        !has(turn) &&
        all.some((each) => has(each) && told.get(each))
      )
        bad.early++;
      told.set(turn, has(turn));
    }
    for (let round = 0; round < 3; round++) for (const device of all) device.sync();
    const someone = all.some(has);
    for (const device of all) {
      if (!someone && device.waits()) bad.stuck++;
      if (someone && !has(device) && !own.has(device) && !device.waits()) bad.free++;
    }
    if (home.said() !== someone && (someone || home.holders() > 0)) bad.stuck++;
    if (all.reduce((sum, device) => sum + device.sync(), 0) > 0) bad.busy++;
    told.clear();
  }
  assert.deepEqual(bad, { stuck: 0, free: 0, busy: 0, early: 0 });
});

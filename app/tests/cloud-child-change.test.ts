import assert from "node:assert/strict";
import test from "node:test";
import { childQuestion } from "../src/lib/cloud/children";
import { emptyRoster, readRoster, syncRoster, type RosterBook } from "../src/lib/cloud/roster";
import { letKidChange } from "../src/lib/kid-changed";
import type { LocalProfileLike } from "../src/lib/profile-sync/types";
import type { SyncItems } from "../src/lib/tv-link/sync";

type Child = NonNullable<LocalProfileLike["kid"]>;
type Look = { name: string; kid: { age: number } | null };
type Mark = { id: string; from: string; is: unknown; ok: boolean; who?: string };
const DAY = 86_400_000;
let now = 1_800_000_000_000;
let ids = 0;

const person = (name: string, more: Partial<LocalProfileLike> = {}): LocalProfileLike => ({
  id: `p${++ids}`,
  name,
  avatar: null,
  color: "#60a5fa",
  isPrimary: false,
  kid: null,
  passwordHash: null,
  hideContent: null,
  lockedTabs: null,
  createdAt: 1,
  ...more,
});
const kid = (age = 7): Child => ({ age, curfewMinutes: null, parentPinHash: null });
/** Sam, whose Pier it is, and Robin, a child. */
const home = (pin: string | null, age = 7) => [
  person("Sam", { isPrimary: true, passwordHash: pin }),
  person("Robin", { kid: kid(age) }),
];

/** The devices of one account, and the file they share. */
function account() {
  let file: SyncItems = {};
  const cards = () =>
    Object.entries(file).filter(([key, item]) => key.startsWith("profile|") && item.v);
  return {
    file: () => file,
    named: (name: string) =>
      cards()
        .map(([, item]) => item.v as unknown as Look)
        .filter((one) => one.name === name),
    mark: (id: string) => file[`by|${id}`]?.v as unknown as Mark | undefined,
    /** An older Pier writes only the card. */
    older(id: string, patch: object | null) {
      const key = `profile|${id}`;
      const v = patch && { ...(file[key].v as object), ...patch };
      file = { ...file, [key]: { at: (now += 1000), v: v as never } };
    },
    /** The file forgets a deletion after a while. */
    forgets(id: string) {
      const { [`profile|${id}`]: _, ...rest } = file;
      file = rest;
    },
    device(name: string, people: LocalProfileLike[]) {
      let book: RosterBook = emptyRoster();
      const self = {
        people,
        open: people[0].id,
        /** What GitHub says; without it the clock of this device is right. */
        time: undefined as number | null | undefined,
        find: (who: string) => self.people.find((one) => one.name === who),
        robin: () => self.find("Robin")!,
        id: () => book.ids[self.robin().id],
        book: () => book,
        sync() {
          now += 1000;
          const round = syncRoster(book, self.people, file, {
            now,
            activeId: self.open,
            newId: () => `n${++ids}`,
            device: name,
            time: self.time,
          });
          file = { ...file, ...round.news };
          if (round.apply) self.people = round.apply.replaceWith;
          book = readRoster(JSON.stringify(book));
          return Object.keys(round.news).length;
        },
        asks: () => childQuestion(book, self.people as never),
        /** With whose PIN the next change to Robin is made. */
        pinOf(who: string) {
          book.granted[self.robin().id] = { who: self.find(who)!.id };
        },
        age(age: number) {
          self.robin().kid = { ...self.robin().kid!, age };
        },
        grown() {
          self.robin().kid = null;
        },
        remove() {
          book.gone.push(self.robin().id);
          self.people = self.people.filter((one) => one.name !== "Robin");
        },
        use() {
          const asked = self.asks()!;
          self.pinOf("Sam");
          if (asked.change === "gone") self.remove();
          else self.robin().kid = letKidChange(self.robin().kid!) as Child | null;
        },
        keep() {
          const one = self.people.find(({ id }) => id === self.asks()!.profile)!;
          book.granted[one.id] = { keep: true };
          if (one.kid) one.kid = { ...one.kid, changed: undefined };
        },
        signOut() {
          book = { ...emptyRoster(), me: book.me, pinSet: book.pinSet };
        },
      };
      return self;
    },
  };
}
type Device = ReturnType<ReturnType<typeof account>["device"]>;
/** Two rounds each to pass things on, and then nobody may have anything left to write. */
function rest(...all: Device[]) {
  for (let n = 0; n < 2; n++) for (const one of all) one.sync();
  for (let n = 0; n < 3; n++) for (const one of all) assert.equal(one.sync(), 0, "it has settled");
}
const two = (tablet: string | null = null, mac: string | null = "PIN") => {
  const cloud = account();
  const [a, b] = [cloud.device("Tablet", home(tablet)), cloud.device("Mac", home(mac))];
  rest(a, b);
  return { cloud, a, b, id: b.id() };
};

for (const change of ["age", "grown", "gone"] as const) {
  const make = (one: Device) =>
    change === "age" ? one.age(12) : change === "grown" ? one.grown() : one.remove();
  const is = change === "age" ? { age: 12 } : change;

  test(`${change} without a PIN: asked where a PIN is, and nothing goes on until then`, () => {
    const { cloud, a, b, id } = two();
    make(a);
    rest(a, b);
    assert.deepEqual(b.asks(), {
      profile: b.robin().id,
      name: "Robin",
      change: is,
      from: "Tablet",
      age: 7,
    });
    assert.equal(b.robin().kid?.age, 7);
    assert.equal(cloud.mark(id)?.ok, false);
    b.people = b.people.map((one) => (one.name === "Robin" ? { ...one, color: "#ff0000" } : one));
    const before = JSON.stringify(cloud.file()[`profile|${id}`]?.v ?? null);
    if (change === "gone") {
      rest(b, a);
      assert.equal(JSON.stringify(cloud.file()[`profile|${id}`].v), before);
      assert.equal(a.find("Robin"), undefined);
    }
    assert.ok(b.asks());
  });

  test(`${change} without a PIN, then Use it: done here, and a third device with the PIN isn't asked again`, () => {
    const { cloud, a, b, id } = two();
    const c = cloud.device("PC", home("PIN"));
    rest(a, b, c);
    make(a);
    a.sync();
    b.sync();
    b.use();
    b.sync();
    assert.equal(cloud.mark(id)?.ok, true);
    assert.equal(cloud.mark(id)?.who, "main");
    rest(b, c, a);
    for (const one of [a, b, c]) {
      assert.equal(one.asks(), null);
      if (change === "gone") assert.equal(one.find("Robin"), undefined);
      else assert.equal(one.robin().kid?.age, change === "age" ? 12 : undefined);
    }
  });

  test(`${change} without a PIN, then Keep: it is as before on every device`, () => {
    const { a, b, cloud } = two();
    const c = cloud.device("PC", home("PIN"));
    rest(a, b, c);
    make(a);
    rest(a, b, c);
    assert.ok(c.asks());
    b.keep();
    rest(b, c, a);
    for (const one of [a, b, c]) {
      assert.equal(one.asks(), null);
      assert.equal(one.robin().kid?.age, 7);
      assert.equal(one.robin().kid?.changed, undefined);
    }
    assert.equal(cloud.named("Robin").length, 1);
  });

  test(`${change} with a grown-up's PIN counts at once, but only where that grown-up has one`, () => {
    for (const mac of ["PIN", "another PIN"]) {
      const { a, b } = two("PIN", mac);
      a.pinOf("Sam");
      make(a);
      rest(a, b);
      assert.equal(b.asks(), null);
      assert.equal(b.find("Robin")?.kid?.age, change === "age" ? 12 : undefined);
    }
    const cloud = account();
    const people = (kim: string | null, sam: string | null) => [
      ...home(sam),
      person("Kim", { passwordHash: kim }),
    ];
    const [a, b] = [
      cloud.device("Tablet", people("PIN", null)),
      cloud.device("Mac", people(null, "PIN")),
    ];
    rest(a, b);
    a.pinOf("Kim");
    make(a);
    rest(a, b);
    assert.deepEqual(b.asks()?.change, is, "Kim has no PIN here");
  });

  test(`${change} with a PIN set the same day is asked, and a day later it isn't`, () => {
    for (const later of [false, true]) {
      const { a, b } = two("PIN");
      a.book().pinSet[a.people[0].id] = { since: now, told: true };
      if (later) now += DAY;
      a.pinOf("Sam");
      make(a);
      rest(a, b);
      assert.equal(!!b.asks(), !later);
    }
  });

  test(`${change} with a PIN set today and the clock moved ahead is still asked`, () => {
    const real = now;
    for (const heard of [true, false]) {
      const { a, b } = two("PIN");
      const github = heard ? now : null;
      a.time = github;
      a.book().pinSet[a.people[0].id] = { since: null };
      a.sync();
      now += 3 * DAY;
      a.pinOf("Sam");
      make(a);
      rest(a, b);
      assert.ok(b.asks(), heard ? "by GitHub's time" : "nobody knows the time");
      now = real;
    }
  });

  test(`${change} where the clock was wrong when the PIN was set: a day of GitHub's time is enough`, () => {
    const { a, b } = two("PIN");
    const github = now;
    now += 400 * DAY;
    a.time = github;
    a.book().pinSet[a.people[0].id] = { since: null };
    a.sync();
    now = github + 2 * DAY;
    a.time = now;
    a.pinOf("Sam");
    make(a);
    // What is set right goes on after what the wrong clock wrote.
    rest(a, b);
    assert.equal(b.asks(), null);
  });

  test(`${change} where no grown-up has a PIN: at once, and without a question`, () => {
    const { a, b } = two(null, null);
    make(a);
    rest(a, b);
    assert.equal(b.asks(), null);
    assert.equal(b.find("Robin")?.kid?.age, change === "age" ? 12 : undefined);
  });

  test(`${change} from an older Pier: asked, with no device named`, () => {
    const { cloud, a, b, id } = two("PIN");
    // An earlier change with the PIN says nothing about this one.
    a.pinOf("Sam");
    a.age(9);
    rest(a, b);
    assert.equal(b.robin().kid?.age, 9);
    cloud.older(id, change === "gone" ? null : { kid: change === "grown" ? null : { age: 12 } });
    b.sync();
    assert.deepEqual(b.asks()?.change, is);
    assert.equal(b.asks()?.from, "");
  });
}

test("a stricter age counts at once and ends an open question", () => {
  const { a, b } = two();
  a.age(12);
  rest(a, b);
  assert.ok(b.asks());
  a.age(5);
  rest(a, b);
  assert.equal(b.asks(), null);
  assert.equal(b.robin().kid?.age, 5);
});

test("a leave counts once: going back to the same age later is asked", () => {
  const { cloud, a, b, id } = two("PIN");
  a.pinOf("Sam");
  a.age(12);
  rest(a, b);
  assert.equal(b.robin().kid?.age, 12);
  cloud.older(id, { kid: { age: 7 } });
  rest(b);
  assert.equal(b.robin().kid?.age, 7);
  cloud.older(id, { kid: { age: 12 } });
  rest(b);
  assert.equal(b.robin().kid?.age, 7);
  assert.deepEqual(b.asks()?.change, { age: 12 });
});

for (const [how, together, open] of [
  ["in one round", true, false],
  ["in two rounds", false, false],
  ["in one round, while the child is open", true, true],
  ["in two rounds, while the child is open", false, true],
] as const)
  test(`the child is deleted and a grown-up of the same name made, ${how}: they are two people`, () => {
    const { cloud, a, b } = two();
    if (open) b.open = b.robin().id;
    a.remove();
    if (!together) rest(a, b);
    a.people = [...a.people, person("Robin")];
    rest(a, b);
    const both = b.people.filter((one) => one.name === "Robin");
    assert.deepEqual(both.map((one) => one.kid?.age ?? null).sort(), [7, null]);
    assert.equal(b.asks()?.change, "gone");
    b.keep();
    rest(b, a);
    assert.equal(cloud.named("Robin").length, 2);
  });

test("signed out and in with a question open: the child comes back everywhere, and is no grown-up's", () => {
  const { cloud, a, b } = two();
  a.remove();
  a.people = [...a.people, person("Robin")];
  rest(a, b);
  b.signOut();
  rest(b, a);
  assert.equal(b.asks(), null);
  assert.deepEqual(
    cloud
      .named("Robin")
      .map((one) => one.kid?.age ?? null)
      .sort(),
    [7, null],
  );
  assert.equal(a.people.filter((one) => one.name === "Robin").length, 2);
});

test("limits that wait for a grown-up don't join the child to a grown-up of another account", () => {
  const { a, b } = two();
  a.grown();
  rest(a, b);
  assert.equal(b.robin().kid?.changed?.kid, null);
  b.signOut();
  const other = account();
  const c = other.device("PC", [person("Sam", { isPrimary: true }), person("Robin")]);
  c.sync();
  // The same device, now with the other account.
  const mac = other.device("Mac", b.people);
  rest(mac, c);
  assert.deepEqual(
    other
      .named("Robin")
      .map((one) => one.kid?.age ?? null)
      .sort(),
    [7, null],
  );
});

test("the account forgets a deletion nobody answered: the child stays and comes back", () => {
  const { cloud, a, b, id } = two();
  a.remove();
  rest(a, b);
  cloud.forgets(id);
  rest(b, a);
  assert.equal(b.asks(), null);
  assert.equal(b.robin().kid?.age, 7);
  assert.equal(a.robin().kid?.age, 7);
});

test("two devices with the PIN, one answers: the other stops asking", () => {
  for (const answer of ["use", "keep"] as const) {
    const { cloud, a, b } = two();
    const c = cloud.device("PC", home("PIN"));
    rest(a, b, c);
    a.remove();
    rest(a, b, c);
    assert.ok(b.asks() && c.asks());
    c[answer]();
    rest(c, b, a);
    assert.equal(b.asks(), null);
    assert.equal(!!b.find("Robin"), answer === "keep");
  }
});

test("a first PIN is said once on the other devices, and never what was there before", () => {
  const { cloud, a, b } = two(null);
  a.people[0].passwordHash = "PIN";
  a.book().pinSet[a.people[0].id] = { since: null };
  rest(a, b);
  assert.deepEqual(
    b.book().pinNews.map(({ profile, from }) => ({ profile, from })),
    [{ profile: b.people[0].id, from: "Tablet" }],
  );
  assert.deepEqual(a.book().pinNews, []);
  assert.ok(!JSON.stringify(cloud.file()).includes('PIN"'));
  const late = cloud.device("PC", home(null));
  rest(late, a, b);
  assert.deepEqual(late.book().pinNews, []);
  assert.equal(b.book().pinNews.length, 1);
});

// BUG 547, part B: a profile with a PIN arrives locked on a new device. Pretend devices on one account.
import assert from "node:assert/strict";
import test from "node:test";
import {
  ANSWER_COUNTS,
  ASK,
  LOCK,
  lockOf,
  setWritesLocks,
  WAIT_TAKES,
} from "../src/lib/cloud/locks";
import { codeFits, makeCode, plainCode, readCode, sealCode } from "../src/lib/cloud/recovery-code";
import { emptyRoster, readRoster, syncRoster, type RosterBook } from "../src/lib/cloud/roster";
import { unlocking, unlockNotice, unlockQuestion } from "../src/lib/cloud/unlock";
import { hasPin, pinIsElsewhere } from "../src/lib/pin-needed";
import type { LocalProfileLike } from "../src/lib/profile-sync/types";
import type { SyncItems } from "../src/lib/tv-link/sync";

let now = 1_800_000_000_000;
let ids = 0;
const HOUR = 3_600_000;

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
const child = (name = "Robin") =>
  person(name, { kid: { age: 7, curfewMinutes: null, parentPinHash: null } });

function account() {
  let file: SyncItems = {};
  return {
    file: () => file,
    set(key: string, v: unknown) {
      file = { ...file, [key]: { at: (now += 1000), v: v as never } };
    },
    device(name: string, people: LocalProfileLike[]) {
      let book: RosterBook = emptyRoster();
      const self = {
        online: true,
        people,
        open: people[0].id,
        find: (who: string) => self.people.find((one) => one.name === who)!,
        book: () => book,
        id: (who: string) => book.ids[self.find(who).id],
        rename(who: string, name: string) {
          self.people = self.people.map((one) => (one.name === who ? { ...one, name } : one));
        },
        remove(who: string) {
          book.gone.push(self.find(who).id);
          self.people = self.people.filter((one) => one.name !== who);
        },
        setPin(who: string, hash: string | null) {
          self.people = self.people.map((one) =>
            one.name === who ? { ...one, passwordHash: hash } : one,
          );
        },
        sync() {
          now += 1000;
          const round = syncRoster(book, self.people, file, {
            now,
            activeId: self.open,
            newId: () => `n${++ids}`,
            device: name,
          });
          file = { ...file, ...round.news };
          if (round.apply) self.people = round.apply.replaceWith;
          book = readRoster(JSON.stringify(book));
          return Object.keys(round.news).length;
        },
        ways: unlocking({
          load: () => readRoster(JSON.stringify(book)),
          save: (next) => void (book = readRoster(JSON.stringify(next))),
          look: async () => {
            if (self.online) self.sync();
            return self.online;
          },
          people: () => self.people,
          now: () => (self.online ? now : null),
          device: async () => name,
        }),
      };
      return self;
    },
  };
}

/** The phone has Sam's PIN; the tablet is new and only has its own first profile. */
function home() {
  const all = account();
  const phone = all.device("Phone", [
    person("Sam", { isPrimary: true, passwordHash: "hash" }),
    person("Kim", { passwordHash: "other" }),
    child(),
  ]);
  phone.sync();
  phone.sync();
  const tablet = all.device("Tablet", [person("Me", { isPrimary: true })]);
  tablet.sync();
  return { all, phone, tablet };
}

test.beforeEach(() => setWritesLocks(true));
test.after(() => setWritesLocks(false));

test("switched off, nothing says that there is a PIN and nothing arrives locked", () => {
  setWritesLocks(false);
  const { all, tablet } = home();
  assert.ok(!Object.keys(all.file()).some((key) => key.startsWith(LOCK)));
  assert.ok(!tablet.people.some(pinIsElsewhere));
});

test("grown-ups arrive locked, also the first profile, and the child is kept in; it comes to rest", () => {
  const { all, phone, tablet } = home();
  assert.ok(pinIsElsewhere(tablet.find("Sam")));
  assert.ok(pinIsElsewhere(tablet.find("Kim")));
  assert.ok(!tablet.find("Robin").passwordHash);
  assert.ok(tablet.find("Robin").id in tablet.book().locked);
  for (let i = 0; i < 3; i++) assert.equal(tablet.sync() + phone.sync(), 0);
  const text = JSON.stringify(all.file());
  assert.ok(!text.includes('"hash"') && !text.includes('"other"') && !text.includes("elsewhere"));
});

test("a profile that is already in use without a PIN stays open", () => {
  const all = account();
  const tv = all.device("TV", [person("Sam", { isPrimary: true })]);
  tv.sync();
  const phone = all.device("Phone", [person("Sam", { isPrimary: true, passwordHash: "hash" })]);
  phone.sync();
  tv.sync();
  assert.equal(lockOf(all.file(), "main")?.pin, true);
  assert.equal(tv.find("Sam").passwordHash, null);
  assert.equal(tv.sync(), 0);
});

test("a PIN taken off elsewhere opens what waits, a damaged lock doesn't", () => {
  const { all, tablet } = home();
  all.set(`${LOCK}main`, { pin: "?" });
  tablet.sync();
  assert.ok(pinIsElsewhere(tablet.find("Sam")));
  all.set(`${LOCK}main`, { pin: false });
  tablet.sync();
  assert.equal(tablet.find("Sam").passwordHash, null);
  assert.ok(pinIsElsewhere(tablet.find("Kim")));
});

test("a lock that can't be read counts as none for a profile that arrives", () => {
  const all = account();
  const phone = all.device("Phone", [person("Sam", { isPrimary: true })]);
  phone.sync();
  all.set(`${LOCK}main`, { pin: 1 });
  const tablet = all.device("Tablet", [person("Me", { isPrimary: true })]);
  tablet.sync();
  assert.equal(tablet.people[0].passwordHash, null);
});

test("allowed on the phone, once, for this profile only", async () => {
  const { phone, tablet } = home();
  const sam = tablet.find("Sam").id;
  assert.deepEqual(await tablet.ways.askToOpen(sam, sam), { is: "waiting" });
  assert.deepEqual(await tablet.ways.answerToAsking(sam, sam), { is: "waiting" });
  assert.equal(unlockQuestion(tablet.book(), tablet.people, now), null, "not asked of itself");
  phone.sync();
  const question = unlockQuestion(phone.book(), phone.people, now)!;
  assert.equal(question.name, "Sam");
  assert.equal(question.from, "Tablet");
  phone.ways.answer(question, true, phone.people);
  assert.equal(unlockQuestion(phone.book(), phone.people, now), null);
  assert.deepEqual(await tablet.ways.answerToAsking(tablet.find("Kim").id, tablet.find("Kim").id), {
    is: "over",
  });
  assert.deepEqual(await tablet.ways.answerToAsking(sam, sam), { is: "open" });
  assert.deepEqual(await tablet.ways.answerToAsking(sam, sam), { is: "over" }, "used up");
});

/** The child's page on the tablet asks to leave for Kim, through the child's own lock. */
async function leavesForKim() {
  const all = home();
  const { phone, tablet } = all;
  const [robin, kim] = [tablet.find("Robin").id, tablet.find("Kim").id];
  assert.deepEqual(await tablet.ways.askToOpen(robin, kim), { is: "waiting" });
  phone.sync();
  const key = `${ASK}${tablet.book().ids[robin]}`;
  const ask = () => all.all.file()[key].v as Record<string, unknown>;
  const question = () => unlockQuestion(phone.book(), phone.people, now);
  const answer = () => phone.ways.answer(question()!, true, phone.people);
  const step = (who = kim) => tablet.ways.answerToAsking(robin, who);
  return { ...all, robin, kim, key, ask, question, answer, step };
}

test("the question names who opens, and the yes is good for nobody else", async () => {
  const { phone, tablet, ask, question, answer, step } = await leavesForKim();
  assert.deepEqual(ask().opens, { id: phone.id("Kim"), name: "Kim" });
  assert.equal(question()!.name, "Kim");
  assert.equal(question()!.itself, false);
  answer();
  assert.deepEqual(ask().opens, { id: phone.id("Kim"), name: "Kim" });
  assert.deepEqual(await step(tablet.find("Sam").id), { is: "over" });
  assert.deepEqual(await step(), { is: "open" });
});

test("an old yes opens nobody who was renamed or deleted since", async () => {
  for (const where of ["phone", "tablet"] as const) {
    const renamed = await leavesForKim();
    renamed.answer();
    renamed[where].rename("Kim", "Lee");
    renamed[where].sync();
    assert.deepEqual(await renamed.step(), { is: "over" }, `renamed on the ${where}`);
  }
  const deleted = await leavesForKim();
  deleted.answer();
  deleted.phone.remove("Kim");
  deleted.phone.sync();
  assert.deepEqual(await deleted.step(), { is: "over" });
  assert.ok(!deleted.tablet.people.some((one) => one.name === "Kim"));
});

test("a false name, or a profile that isn't here, can't be allowed", async () => {
  const { all, phone, key, ask, question, step } = await leavesForKim();
  const honest = question()!;
  for (const opens of [
    { id: phone.id("Sam"), name: "Kim" },
    { id: "nobody", name: "Kim" },
    // What can't be read is no question from an older app.
    { id: phone.id("Kim"), name: "K".repeat(201) },
    { id: phone.id("Kim") },
    "Kim",
    null,
  ]) {
    all.set(key, { ...ask(), opens });
    phone.sync();
    assert.equal(question()!.unknown, true);
    assert.equal(question()!.name, null);
    phone.ways.answer(question()!, true, phone.people);
    phone.ways.answer(honest, true, phone.people);
    assert.equal(ask().state, "asked");
  }
  assert.notEqual((await step()).is, "open");
});

test("a yes that came back for somebody else, or without a name, opens nothing", async () => {
  for (const opens of [{ id: "main", name: "Sam" }, { id: "main", name: "Kim" }, undefined]) {
    const { all, ask, key, answer, step } = await leavesForKim();
    answer();
    const { opens: _, ...rest } = ask();
    assert.equal(rest.state, "yes");
    all.set(key, opens ? { ...rest, opens } : rest);
    assert.deepEqual(await step(), { is: "over" });
  }
});

test("a question from an older app names nobody and can be answered", async () => {
  const { all, phone, key, ask, question, answer } = await leavesForKim();
  const { opens: _, ...rest } = ask();
  all.set(key, rest);
  phone.sync();
  assert.equal(question()!.name, null);
  assert.equal(question()!.unknown, false);
  answer();
  assert.equal(ask().state, "yes");
});

test("the wait is for one profile too, and a rename ends it", async () => {
  const { phone, tablet } = home();
  const [robin, kim] = [tablet.find("Robin").id, tablet.find("Kim").id];
  await tablet.ways.waitToOpen(robin, kim, true);
  phone.sync();
  const notice = unlockNotice(phone.book(), now)!;
  assert.deepEqual([notice.name, notice.opens], ["Kim", true]);
  const other = await tablet.ways.waitToOpen(robin, tablet.find("Sam").id, true);
  assert.deepEqual(other.is === "runs" && [other.from, other.name], ["Tablet", "Kim"]);
  phone.rename("Kim", "Lee");
  phone.sync();
  now += WAIT_TAKES;
  assert.deepEqual(await tablet.ways.waitToOpen(robin, kim, false), { is: "over" });
  await tablet.ways.waitToOpen(robin, kim, true);
  now += WAIT_TAKES;
  assert.deepEqual(await tablet.ways.waitToOpen(robin, kim, false), { is: "open" });
});

test("a grown-up deleted elsewhere is gone here too, and a new one of that name has no lock", () => {
  const { phone, tablet } = home();
  phone.remove("Kim");
  phone.sync();
  tablet.sync();
  assert.ok(!tablet.people.some((one) => one.name === "Kim"));
  assert.ok(tablet.find("Robin").id in tablet.book().locked, "the child stays in");
  phone.people = [...phone.people, person("Kim")];
  phone.sync();
  tablet.sync();
  assert.ok(!tablet.find("Kim").passwordHash);
  for (let i = 0; i < 3; i++) assert.equal(tablet.sync() + phone.sync(), 0);
});

test("refused, or answered too late", async () => {
  const { phone, tablet } = home();
  const sam = tablet.find("Sam").id;
  await tablet.ways.askToOpen(sam, sam);
  phone.sync();
  phone.ways.answer(unlockQuestion(phone.book(), phone.people, now)!, false, phone.people);
  assert.deepEqual(await tablet.ways.answerToAsking(sam, sam), { is: "refused" });

  await tablet.ways.askToOpen(sam, sam);
  phone.sync();
  const question = unlockQuestion(phone.book(), phone.people, now)!;
  now += ANSWER_COUNTS + 60_000;
  assert.equal(unlockQuestion(phone.book(), phone.people, now), null);
  phone.ways.answer(question, true, phone.people);
  assert.deepEqual(await tablet.ways.answerToAsking(sam, sam), { is: "over" });
});

test("a yes for somebody else's question opens nothing", async () => {
  const { all, phone, tablet } = home();
  const sam = tablet.find("Sam").id;
  await tablet.ways.askToOpen(sam, sam);
  const box = all.device("Box", [person("Me", { isPrimary: true })]);
  box.sync();
  await box.ways.askToOpen(box.find("Sam").id, box.find("Sam").id);
  phone.sync();
  phone.ways.answer(unlockQuestion(phone.book(), phone.people, now)!, true, phone.people);
  assert.deepEqual(await tablet.ways.answerToAsking(sam, sam), { is: "over" });
  assert.deepEqual(await box.ways.answerToAsking(box.find("Sam").id, box.find("Sam").id), {
    is: "open",
  });
});

test("a device without the PIN neither is asked nor can answer", async () => {
  const { all, tablet } = home();
  await tablet.ways.askToOpen(tablet.find("Sam").id, tablet.find("Sam").id);
  const box = all.device("Box", [person("Me", { isPrimary: true })]);
  box.sync();
  assert.equal(unlockQuestion(box.book(), box.people, now), null);
});

test("without the internet nothing opens", async () => {
  const { phone, tablet } = home();
  const sam = tablet.find("Sam").id;
  await tablet.ways.askToOpen(sam, sam);
  phone.sync();
  phone.ways.answer(unlockQuestion(phone.book(), phone.people, now)!, true, phone.people);
  tablet.online = false;
  assert.deepEqual(await tablet.ways.answerToAsking(sam, sam), { is: "offline" });
  assert.deepEqual(await tablet.ways.waitToOpen(sam, sam, true), { is: "offline" });
  tablet.online = true;
  assert.deepEqual(await tablet.ways.answerToAsking(sam, sam), { is: "open" });
});

test("the wait: told everywhere, opens after 24 hours and not before, once", async () => {
  const { phone, tablet } = home();
  const sam = tablet.find("Sam").id;
  assert.deepEqual(await tablet.ways.waitToOpen(sam, sam, false), { is: "over" });
  const runs = await tablet.ways.waitToOpen(sam, sam, true);
  assert.equal(runs.is === "runs" && runs.from, null);
  phone.sync();
  const notice = unlockNotice(phone.book(), now)!;
  assert.equal(notice.name, "Sam");
  assert.equal(notice.from, "Tablet");
  assert.equal(unlockNotice(tablet.book(), now), null);
  now += WAIT_TAKES - 60_000;
  assert.equal((await tablet.ways.waitToOpen(sam, sam, false)).is, "runs");
  now += 60_000;
  assert.deepEqual(await tablet.ways.waitToOpen(sam, sam, false), { is: "open" });
  assert.deepEqual(await tablet.ways.waitToOpen(sam, sam, false), { is: "over" });
});

test("stopped: opens never, and another one starts only a day after it began", async () => {
  const { all, phone, tablet } = home();
  const sam = tablet.find("Sam").id;
  await tablet.ways.waitToOpen(sam, sam, true);
  phone.sync();
  phone.ways.stop(unlockNotice(phone.book(), now)!);
  assert.equal((await tablet.ways.waitToOpen(sam, sam, true)).is, "stopped");
  const box = all.device("Box", [person("Me", { isPrimary: true })]);
  box.sync();
  assert.equal(
    (await box.ways.waitToOpen(box.find("Sam").id, box.find("Sam").id, true)).is,
    "stopped",
  );
  now += WAIT_TAKES;
  assert.deepEqual(await tablet.ways.waitToOpen(sam, sam, false), { is: "over" });
  assert.equal((await tablet.ways.waitToOpen(sam, sam, true)).is, "runs");
});

test("a stop that arrives when the time is over still counts", async () => {
  const { phone, tablet } = home();
  const sam = tablet.find("Sam").id;
  await tablet.ways.waitToOpen(sam, sam, true);
  phone.sync();
  const notice = unlockNotice(phone.book(), now)!;
  now += 23 * HOUR;
  phone.ways.stop(notice);
  now += 2 * HOUR;
  assert.notEqual((await tablet.ways.waitToOpen(sam, sam, false)).is, "open");
});

test("no other device takes the place of a wait that runs", async () => {
  const { all, tablet } = home();
  await tablet.ways.waitToOpen(tablet.find("Sam").id, tablet.find("Sam").id, true);
  const box = all.device("Box", [person("Me", { isPrimary: true })]);
  box.sync();
  const step = await box.ways.waitToOpen(box.find("Sam").id, box.find("Sam").id, true);
  assert.equal(step.is === "runs" && step.from, "Tablet");
});

test("a PIN that is chosen here ends the lock and lets the child out as well", () => {
  const { phone, tablet } = home();
  tablet.setPin("Sam", "new");
  tablet.sync();
  assert.ok(hasPin(tablet.find("Sam")));
  assert.ok(!(tablet.find("Robin").id in tablet.book().locked));
  assert.ok(pinIsElsewhere(tablet.find("Kim")));
  for (let i = 0; i < 3; i++) phone.sync() + tablet.sync();
  assert.equal(tablet.sync() + phone.sync(), 0);
});

test("a recovery code: right however it is typed, wrong otherwise, and never in what is stored", async () => {
  const code = makeCode();
  assert.match(code, /^([A-HJKMNP-TV-Z2-9]{4}-){3}[A-HJKMNP-TV-Z2-9]{4}$/);
  const sealed = await sealCode(code);
  assert.deepEqual(readCode(JSON.parse(JSON.stringify(sealed))), sealed);
  assert.ok(await codeFits(sealed, ` ${code.toLowerCase().replaceAll("-", " ")} `));
  assert.ok(!(await codeFits(sealed, makeCode())));
  assert.equal(plainCode("ABCD-EFGH"), null);
  assert.ok(!JSON.stringify(sealed).includes(plainCode(code)!));
});

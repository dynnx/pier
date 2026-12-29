// BUG 547, part B: what stands on the screen, with the app's own saving on this device.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";

const React = await import("react");
const { PasswordPrompt } = await import("../src/components/profile-picker/password-prompt.tsx");
const { ChildNews } = await import("../src/components/child-news.tsx");
const { ConfirmActionModal } = await import("../src/components/confirm-action-modal.tsx");
const { resolveConfirmAction } = await import("../src/lib/confirm-action.ts");
const { hearGitHubTime } = await import("../src/lib/cloud/github-time.ts");
const { LOCK, lockValue, readAsk, readWait, setWritesLocks } =
  await import("../src/lib/cloud/locks.ts");
const { makeCode, sealCode } = await import("../src/lib/cloud/recovery-code.ts");
const { syncRoster } = await import("../src/lib/cloud/roster.ts");
const { forgetRosterBook, loadRosterBook, saveRosterBook } =
  await import("../src/lib/cloud/roster-shelf.ts");
const { writeFile } = await import("../src/lib/cloud/document.ts");
const { CloudSeal, newSalt, SEAL_CHECK_FILE, sealedFileName } =
  await import("../src/lib/cloud/seal.ts");
const { sendToGitHubWith } = await import("../src/lib/cloud/send.ts");
const { rememberGist, signedIn, signOutOfGitHub } = await import("../src/lib/cloud/session.ts");
const { askParentToSwitch } = await import("../src/lib/kid-lock.ts");
const { needsCode } = await import("../src/lib/cloud/unlock.ts");
const { hasPin, pinIsElsewhere } = await import("../src/lib/pin-needed.ts");
const { hashProfilePassword, verifyProfilePassword } =
  await import("../src/lib/profile-password.ts");
const { useProfiles } = await import("../src/lib/profiles.tsx");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
type Items = Parameters<typeof syncRoster>[2];

let file: Items = {};
let at = Date.now();
let ids = 0;
async function sync() {
  const book = loadRosterBook();
  const round = syncRoster(book, readLocalRoster(), file, {
    now: (at += 1000),
    activeId: now.activeId,
    newId: () => `n${++ids}`,
    device: "Mac",
  });
  await act(async () => {
    saveRosterBook(book);
    if (round.apply) applyRoster(round.apply);
  });
  file = { ...file, ...round.news };
  await wait();
}
const put = (key: string, v: unknown) =>
  (file = { ...file, [key]: { at: (at += 1000), v: v as never } });
const card = (name: string, kid: object | null = null) => ({
  name,
  avatar: null,
  color: "#60a5fa",
  kid,
  n: 1,
});

const text = () => document.body.textContent!;
const alex = () => now.profiles.find((one) => one.name === "Alex")!;
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((one) => one.textContent!.trim() === label);
async function click(label: string) {
  assert.ok(button(label), `there is a button "${label}" in: ${text()}`);
  await act(async () => button(label)!.click());
  await wait();
}
async function type(words: string) {
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
  assert.ok(input);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype as object,
      "value",
    )!.set!.call(input, words);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((done) => setTimeout(done, 80));
  });
  await wait();
}

/** Alex and Sam came with the account, and Alex's PIN is on the phone. */
async function arrives(code: Awaited<ReturnType<typeof sealCode>> | null = null) {
  file = {};
  put("profile|main", card("Alex"));
  put("profile|s", card("Sam", { age: 7 }));
  put(`${LOCK}main`, lockValue(code));
  put(`${LOCK}s`, lockValue(code));
  await sync();
}

let opened = 0;
function Prompt() {
  const one = useProfiles().profiles.find((other) => other.name === "Alex");
  // The picker opens it for somebody with a PIN only.
  const asked = React.useRef(false);
  asked.current ||= !!one?.passwordHash;
  return one && asked.current ? (
    <PasswordPrompt profile={one} onSuccess={() => void opened++} onCancel={() => {}} />
  ) : null;
}
async function start(page: React.ReactNode) {
  opened = 0;
  file = {};
  resolveConfirmAction(null);
  twoPeople("Pier");
  hearGitHubTime(null);
  return mount(
    <>
      {page}
      <ConfirmActionModal />
    </>,
  );
}

test("the ways in, the right code after a wrong one, and a PIN of this device", async () => {
  const code = makeCode();
  const close = await start(<Prompt />);
  try {
    await arrives(await sealCode(code, 100_000));
    assert.ok(pinIsElsewhere(alex()));
    assert.ok(
      text().includes("Alex has a PIN") && text().includes("It was set on another device."),
    );
    assert.ok(!button("Enter sync passphrase"), "the account has none");
    assert.ok(button("Allow from another device") && button("None of these works"));
    await click("Use recovery code");
    await type(makeCode());
    await click("Unlock");
    await wait(500);
    assert.ok(text().includes("That code isn't right. Try again."));
    assert.ok(pinIsElsewhere(alex()));
    await type(code.toLowerCase());
    await click("Unlock");
    await wait(500);
    assert.ok(text().includes("Choose a PIN for Alex on this device."));
    assert.equal(opened, 0, "not before a PIN is chosen");
    await type("2468");
    await type("2468");
    await wait(300);
    assert.ok(hasPin(alex()));
    assert.ok(await verifyProfilePassword("2468", alex().passwordHash!));
    assert.equal(opened, 1);
  } finally {
    await close();
  }
});

/** GitHub with one sync file, sealed with that passphrase. Null: the PIN isn't in there. */
async function sealedAccount(words: string, pin: string | null) {
  const seal = (await CloudSeal.derive(words, newSalt(), 100_000))!;
  const name = sealedFileName("main");
  const items = pin ? { "key|pin": { at: 1, v: pin } } : {};
  const files: Record<string, string> = {
    [SEAL_CHECK_FILE]: await seal.checkText(),
    [name]: await seal.seal(writeFile({ rest: {}, items }), name),
  };
  const gist = {
    id: "abc1",
    updated_at: "1",
    files: Object.fromEntries(
      Object.entries(files).map(([filename, content]) => [filename, { filename, content }]),
    ),
  };
  sendToGitHubWith(async () => Response.json(gist));
  signedIn({ login: "someone", name: null, avatar: null } as never, "made-up");
  rememberGist("abc1");
  saveRosterBook({ ...loadRosterBook(), passphrase: true });
}

for (const pin of ["1357", null])
  test(`the sync passphrase ${pin ? "brings the PIN, which is asked for" : "says so when the PIN isn't in there"}`, async () => {
    const close = await start(<Prompt />);
    try {
      await arrives();
      await act(async () => sealedAccount("correct horse", pin));
      await wait();
      await click("Enter sync passphrase");
      await type("wrong horse");
      await click("Unlock");
      await wait(900);
      assert.ok(text().includes("That passphrase isn't right. Try again."), text());
      assert.ok(pinIsElsewhere(alex()));
      await type("correct horse");
      await click("Unlock");
      await wait(900);
      if (!pin) {
        assert.ok(text().includes("This profile's PIN isn't in your synced data."), text());
        assert.ok(pinIsElsewhere(alex()));
        return;
      }
      assert.ok(await verifyProfilePassword(pin, alex().passwordHash!));
      assert.equal(opened, 0, "it is still to be typed");
      assert.ok(text().includes("Enter Alex's PIN"), text());
      assert.ok(!text().includes("Choose a PIN"));
    } finally {
      signOutOfGitHub();
      sendToGitHubWith(null);
      await close();
    }
  });

test("changing a child's limits past the lock isn't asked of other devices", async () => {
  const code = makeCode();
  const close = await start(null);
  try {
    await open("Sam");
    await arrives(await sealCode(code, 100_000));
    let changed = 0;
    await act(async () => askParentToSwitch({ limits: true, change: () => void changed++ }));
    await wait();
    assert.ok(text().includes("Set one for Alex here first."), text());
    assert.ok(!button("Allow from another device") && !button("This doesn't work"));
    await click("Use recovery code");
    assert.ok(text().includes("Enter this profile's recovery code."));
    await type(code);
    await click("Unlock");
    await wait(500);
    assert.equal(changed, 1);
    assert.equal(now.activeProfile?.name, "Sam");
  } finally {
    await close();
  }
});

test("five wrong codes have to wait like wrong PINs", async () => {
  const close = await start(<Prompt />);
  try {
    const code = makeCode();
    await arrives(await sealCode(code, 100_000));
    await click("Use recovery code");
    for (let i = 0; i < 5; i++) {
      await type(makeCode());
      await click("Unlock");
      await wait(300);
    }
    assert.match(text(), /Try again in 0:\d\d/);
    await type(code);
    assert.ok(button("Unlock")!.disabled);
    assert.ok(pinIsElsewhere(alex()));
  } finally {
    await close();
  }
});

test("without a code the last line reads otherwise, and a first PIN can't be set past the lock", async () => {
  const close = await start(<Prompt />);
  try {
    await arrives();
    assert.ok(!button("Use recovery code") && button("This doesn't work"));
    await click("This doesn't work");
    assert.ok(text().includes("Connect to the internet to unlock this profile."));
    assert.equal(opened, 0);
  } finally {
    await close();
  }
});

test("the PIN taken off elsewhere opens it", async () => {
  const close = await start(<Prompt />);
  try {
    await arrives();
    put(`${LOCK}main`, { pin: false });
    await sync();
    assert.equal(alex().passwordHash, null);
    assert.equal(opened, 1);
  } finally {
    await close();
  }
});

test("a child can't leave past the lock", async () => {
  const close = await start(null);
  try {
    await open("Sam");
    await arrives();
    put("profile|k", card("Kim", { age: 9 }));
    await sync();
    await act(async () => void now.selectProfile(alex().id, { unlocked: true }));
    await wait();
    assert.equal(now.activeProfile?.name, "Sam", "only by the picker, which asks");
    const kim = now.profiles.find((one) => one.name === "Kim")!;
    await act(async () => void now.selectProfile(kim.id));
    await wait();
    assert.equal(now.activeProfile?.name, "Sam");
    assert.ok(text().includes("Leaving Sam's profile needs a grown-up"));
    await click("This doesn't work");
    assert.equal(now.activeProfile?.name, "Sam");
  } finally {
    await close();
  }
});

test("a grown-up here is asked by name whether another device may open the profile", async () => {
  setWritesLocks(true);
  const close = await start(<ChildNews busy={false} />);
  try {
    const passwordHash = await hashProfilePassword("1357");
    await act(async () => now.updateProfile("alex", { passwordHash }));
    await sync();
    const id = loadRosterBook().ids.alex;
    hearGitHubTime(new Date().toUTCString());
    const ask = (opens?: object, of = id) =>
      put(`ask|${of}`, { id: `q${++ids}`, from: "Tablet", t: Date.now(), state: "asked", opens });
    const sam = loadRosterBook().ids.sam;
    ask({ id, name: "Alex" }, sam);
    await sync();
    assert.ok(text().includes("Allow Tablet to open Alex's profile?"));
    assert.ok(text().includes("A child's profile is open there."));
    await click("Don't allow");
    ask(undefined, sam);
    await sync();
    assert.ok(text().includes("Allow Tablet to leave this child's profile?"));
    await click("Don't allow");
    ask();
    await sync();
    assert.ok(text().includes("Allow Tablet to open a profile?"));
    await click("Don't allow");
    // The name of one and the id of another.
    ask({ id: sam, name: "Alex" });
    await sync();
    assert.ok(text().includes("This profile isn't on this device yet. Sync and try again."));
    assert.ok(!button("Allow"));
    await click("OK");
    assert.ok(!text().includes("isn't on this device yet"));
    assert.equal(readAsk(loadRosterBook().items[`ask|${id}`].v)?.state, "asked");
    ask({ id, name: "Alex" });
    await sync();
    assert.ok(!text().includes("A child's profile is open there."));
    assert.ok(text().includes("Allow Tablet to open Alex's profile?"));
    await click("Allow");
    const state = () => readAsk(loadRosterBook().items[`ask|${id}`].v)?.state;
    assert.equal(state(), "asked", "not before the PIN");
    await type("1357");
    await wait(300);
    assert.equal(state(), "yes");

    put(`wait|${id}`, { id: "w", from: "Tablet", t: Date.now(), state: "running" });
    await sync();
    assert.match(text(), /Tablet can set a new PIN for Alex from /);
    await click("OK");
    const opens = { id, name: "Alex" };
    put(`wait|${id}`, { id: "w2", from: "Tablet", t: Date.now(), state: "running", opens });
    await sync();
    assert.match(text(), /Tablet can open Alex's profile from /);
    await click("Stop it");
    assert.equal(readWait(loadRosterBook().items[`wait|${id}`].v)?.state, "stopped");
    assert.ok(needsCode(loadRosterBook(), alex()));
  } finally {
    setWritesLocks(false);
    await close();
  }
});

test("a grown-up in use without a PIN is offered one, once", async () => {
  const close = await start(<ChildNews busy={false} />);
  try {
    await sync();
    put(`${LOCK}${loadRosterBook().ids.alex}`, { pin: true });
    await sync();
    assert.equal(alex().passwordHash, null, "it stays open");
    assert.ok(text().includes("This profile has a PIN on another device. Set one here too?"));
    await click("Not now");
    assert.ok(!text().includes("Set one here too?"));
    await sync();
    assert.ok(!text().includes("Set one here too?"));
  } finally {
    await close();
  }
});

test("signing out leaves what came with the account locked", async () => {
  const close = await start(null);
  try {
    file = {};
    await sync();
    put("profile|k", card("Kim"));
    put(`${LOCK}k`, { pin: true });
    await sync();
    const kim = () => now.profiles.find((one) => one.name === "Kim")!;
    assert.ok(pinIsElsewhere(kim()));
    await act(async () => forgetRosterBook());
    await wait();
    assert.ok(pinIsElsewhere(kim()));
  } finally {
    await close();
  }
});

// BUG 603: what another device did to a child's profile is asked here, with the app's own saving.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, twoPeople, wait } from "./helpers/two-people.tsx";

const { enterBigPicture, exitBigPicture } = await import("../src/lib/big-picture.tsx");
const { ChildNews } = await import("../src/components/child-news.tsx");
const { ConfirmActionModal } = await import("../src/components/confirm-action-modal.tsx");
const { resolveConfirmAction } = await import("../src/lib/confirm-action.ts");
const { noteNewPin } = await import("../src/lib/cloud/children.ts");
const { syncRoster } = await import("../src/lib/cloud/roster.ts");
const { loadRosterBook, saveRosterBook } = await import("../src/lib/cloud/roster-shelf.ts");
const { GitHub } = await import("../src/lib/cloud/github.ts");
const { gitHubAbout, gitHubNow, hearGitHubTime } = await import("../src/lib/cloud/github-time.ts");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
type Items = Parameters<typeof syncRoster>[2];
type Mark = { ok: boolean; who?: string; from: string; is: unknown };

const PIN = "1357";
let file: Items = {};
let at = Date.now();
let ids = 0;

/** A round as the sync does it: the book and the profiles go through what the app saves. */
async function sync(): Promise<number> {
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
  return Object.keys(round.news).length;
}
const samKey = () =>
  Object.keys(file).find((key) => (file[key].v as { name?: string } | null)?.name === "Sam")!;
/** The tablet does this to Sam, with nobody's PIN. */
async function elsewhere(kid: { age: number } | null | "gone") {
  const key = samKey();
  const id = key.slice("profile|".length);
  const v = kid === "gone" ? null : { ...(file[key].v as object), kid };
  const is = kid === "gone" ? "gone" : (kid ?? "grown");
  at += 1000;
  file = {
    ...file,
    [key]: { at, v: v as never },
    [`by|${id}`]: { at, v: { id: `t${++ids}`, from: "Tablet", is, ok: false } },
  };
  await sync();
  return () => file[`by|${id}`].v as unknown as Mark;
}

const text = () => document.body.textContent!;
const sam = () => now.profiles.find((one) => one.name === "Sam");
async function click(label: string) {
  const button = [...document.querySelectorAll("button")].find(
    (one) => one.textContent!.trim() === label,
  );
  assert.ok(button, `there is a button "${label}"`);
  await act(async () => button.click());
  await wait();
}
async function type(pin: string) {
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
  assert.ok(input);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype as object,
      "value",
    )!.set!.call(input, pin);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((done) => setTimeout(done, 60));
  });
  await wait();
}

async function start(pin: string | null = PIN, busy = false) {
  file = {};
  resolveConfirmAction(null);
  twoPeople("Pier");
  const close = await mount(
    <>
      <ChildNews busy={busy} />
      <ConfirmActionModal />
    </>,
  );
  if (pin) {
    const passwordHash = await hashProfilePassword(pin);
    await act(async () => now.updateProfile("alex", { passwordHash }));
  }
  await sync();
  assert.equal(await sync(), 0);
  return close;
}

for (const [what, kid, line, question, use, keep] of [
  ["removed", "gone", "Sam was removed on Tablet.", "Remove it here too?", "Remove", "Keep"],
  [
    "a looser age",
    { age: 12 },
    "Sam's age limit was changed to 12 on Tablet.",
    "Do the same here?",
    "Do the same",
    "Keep 7",
  ],
  [
    "made a grown-up",
    null,
    "Sam was made a grown-up's profile on Tablet.",
    "Do the same here?",
    "Do the same",
    "Keep the limits",
  ],
] as const) {
  test(`${what}: ${use} asks for the PIN and does it, with whose PIN it was for the others`, async () => {
    const close = await start();
    try {
      const mark = await elsewhere(kid);
      assert.ok(text().includes(line) && text().includes(question));
      assert.equal(sam()?.kid?.age, 7);
      await click(use);
      assert.equal(sam()?.kid?.age, 7, "not before the PIN");
      assert.ok(text().includes("Only a grown-up can do this. Enter Alex's PIN."));
      await type("0000");
      assert.equal(sam()?.kid?.age, 7);
      await type(PIN);
      if (kid === "gone") assert.equal(sam(), undefined);
      else assert.equal(sam()?.kid?.age, kid?.age);
      await sync();
      assert.ok(mark().ok);
      assert.equal(mark().who, "main");
      assert.equal(mark().from, "Mac");
      assert.equal(await sync(), 0);
      assert.ok(!text().includes(line));
    } finally {
      await close();
    }
  });

  test(`${what}: ${keep} needs no PIN and brings it back everywhere`, async () => {
    const close = await start();
    try {
      await elsewhere(kid);
      await click(keep);
      assert.equal(document.querySelector('[role="dialog"]'), null);
      await sync();
      const card = file[samKey()].v as { kid: { age: number } };
      assert.equal(card.kid.age, 7);
      assert.equal(sam()?.kid?.age, 7);
      assert.equal(sam()?.kid?.changed, undefined);
      assert.equal(await sync(), 0);
      assert.ok(!text().includes(line));
    } finally {
      await close();
    }
  });
}

test("closed without an answer it asks again only when Pier comes to the front", async () => {
  const close = await start();
  try {
    await elsewhere("gone");
    await act(async () => resolveConfirmAction(null));
    await sync();
    assert.ok(!text().includes("Sam was removed"));
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await wait();
    assert.ok(text().includes("Sam was removed on Tablet."));
  } finally {
    await close();
  }
});

test("never in the child's own profile, and never over a video", async () => {
  let close = await start();
  try {
    await act(async () => void now.selectProfile("sam", { unlocked: true, parent: true }));
    await elsewhere(null);
    assert.ok(!text().includes("Tablet"));
    assert.equal(sam()?.kid?.age, 7);
  } finally {
    await close();
  }
  close = await start(PIN, true);
  try {
    await elsewhere("gone");
    assert.ok(!text().includes("Tablet"));
    assert.ok(sam());
  } finally {
    await close();
  }
});

test("another device answered while the question was open: nothing is done twice", async () => {
  const close = await start();
  try {
    await elsewhere({ age: 12 });
    await elsewhere({ age: 5 });
    await click("Do the same");
    if (document.querySelector('[role="dialog"] input')) await type(PIN);
    assert.equal(sam()?.kid?.age, 5);
    assert.equal(sam()?.kid?.changed, undefined);
  } finally {
    await close();
  }
});

test("a grown-up's first PIN set here goes along, and one from elsewhere is said once", async () => {
  const close = await start(null);
  try {
    noteNewPin("sam");
    assert.deepEqual(loadRosterBook().pinSet, {}, "a child's is no news");
    noteNewPin("alex");
    const passwordHash = await hashProfilePassword(PIN);
    await act(async () => now.updateProfile("alex", { passwordHash }));
    await sync();
    assert.ok(loadRosterBook().pinSet.alex.since, "the day begins with the first round");
    const own = file["pinned|main"].v as { id: string; from: string };
    assert.equal(own.from, "Mac");
    assert.ok(!JSON.stringify(file).includes(passwordHash.slice(0, 12)));
    assert.equal(await sync(), 0);
    noteNewPin("alex");
    assert.equal(await sync(), 0, "another PIN is no first one");

    file = { ...file, "pinned|main": { at: (at += 1000), v: { id: "t", from: "Tablet" } } };
    await sync();
    assert.ok(text().includes("A PIN was set for Alex on Tablet."));
    const buttons = [...document.querySelectorAll('[role="dialog"] button')];
    assert.deepEqual(
      buttons.map((one) => one.textContent),
      ["OK"],
    );
    await click("OK");
    assert.equal(await sync(), 0);
    assert.ok(!text().includes("A PIN was set"));
  } finally {
    await close();
  }
});

test("on the television a question that is asked before Big Picture is there shows once it is", async () => {
  // It comes while nothing can ask it.
  let close = await start(null, true);
  const parentPinHash = await hashProfilePassword(PIN);
  await act(async () => now.updateProfile("sam", { kid: { ...sam()!.kid!, parentPinHash } }));
  await sync();
  await elsewhere("gone");
  await close();
  await act(async () => enterBigPicture());
  close = await mount(
    <>
      <ChildNews busy={false} />
      <ConfirmActionModal />
    </>,
  );
  const shell = document.createElement("div");
  shell.setAttribute("data-bp-root", "");
  try {
    await wait();
    assert.ok(!text().includes("Sam was removed"));
    document.body.append(shell);
    await wait();
    assert.ok(shell.textContent!.includes("Sam was removed"));
    // It is drawn anew, as when the language changes.
    const next = shell.cloneNode() as HTMLElement;
    await act(async () => shell.replaceWith(next));
    await wait();
    assert.ok(next.textContent!.includes("Sam was removed"));
    next.remove();
  } finally {
    await act(async () => exitBigPicture());
    await close();
    shell.remove();
  }
});

test("GitHub's time comes with its answers, in a browser by the line it can see", async () => {
  hearGitHubTime(null);
  const said = Date.UTC(2027, 0, 5, 12);
  const headers = [
    { "x-ratelimit-reset": String(said / 1000 + 1800) },
    { date: new Date(said).toUTCString(), "x-ratelimit-reset": "1" },
  ];
  const github = new GitHub(async () =>
    Response.json({ login: "a" }, { headers: headers.shift() }),
  );
  const near = (time: number | null, wanted: number) =>
    assert.ok(time !== null && time >= wanted && time < wanted + 5000, `${time}`);
  await github.user("made-up").catch(() => {});
  assert.equal(gitHubNow(), null);
  near(gitHubAbout(), said + 1_800_000);
  await github.user("made-up").catch(() => {});
  near(gitHubNow(), said);
  near(gitHubAbout(), said);
});

// BUG 547, part B: while a grown-up's PIN is only on another device, the first one here is their own.
import assert from "node:assert/strict";
import test from "node:test";
import { act, button, click, now, pinField, start } from "./helpers/profile-editor.tsx";

const { ConfirmActionModal } = await import("../src/components/confirm-action-modal.tsx");
const { LOCK, lockValue } = await import("../src/lib/cloud/locks.ts");
const { syncRoster } = await import("../src/lib/cloud/roster.ts");
const { loadRosterBook, saveRosterBook } = await import("../src/lib/cloud/roster-shelf.ts");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");

const text = () => document.body.textContent!;
const FIRST = "A grown-up's PIN was set on another device. Set one for Alex here first.";

/** Alex and Kim have no PIN here. Sam, a child, came with the account while its lock is elsewhere. */
async function household() {
  const people = [
    { id: "alex", name: "Alex" },
    { id: "kim", name: "Kim" },
  ];
  const close = await start(people, "alex", {}, <ConfirmActionModal />);
  const card = { name: "Sam", avatar: null, color: "#60a5fa", kid: { age: 7 }, n: 1 };
  const at = Date.now();
  const file = { "profile|s": { at, v: card }, [`${LOCK}s`]: { at, v: lockValue() } };
  const book = loadRosterBook();
  const round = syncRoster(book, readLocalRoster(), file, {
    now: at + 1000,
    activeId: "alex",
    newId: () => crypto.randomUUID(),
  });
  await act(async () => {
    saveRosterBook(book);
    applyRoster(round.apply!);
  });
  assert.ok(now.profiles.some((one) => one.name === "Sam"));
  return close;
}
const press = (start: string) =>
  act(async () => {
    const found = [...document.querySelectorAll("button")].find((one) =>
      one.textContent?.startsWith(start),
    );
    assert.ok(found, `${start}: ${text()}`);
    found.click();
    await new Promise((done) => setTimeout(done, 20));
  });

test("no first PIN for another grown-up", async () => {
  const close = await household();
  try {
    await click("Edit Kim");
    await press("Security");
    await click("Set PIN");
    assert.ok(text().includes(FIRST), text());
    await click("OK");
    assert.ok(!text().includes(FIRST));
    assert.ok(button("Set PIN") && !pinField());
  } finally {
    await close();
  }
});

test("the grown-up who is here sets their own", async () => {
  const close = await household();
  try {
    await click("Edit Alex");
    await press("Security");
    await click("Set PIN");
    assert.ok(!text().includes(FIRST));
    assert.ok(pinField(), text());
  } finally {
    await close();
  }
});

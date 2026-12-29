import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";

function page(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const at = { owner: "ada" as string | null, sent: 0, told: 0, offline: false };
  const h = hookHarness("src/views/collections/use-send-later.ts", "useSendLater", {});
  const hook = h.render({
    send: async () => {
      at.sent++;
      if (at.offline) throw new Error("offline");
    },
    owner: () => at.owner,
    failed: () => at.told++,
  });
  const wait = async (ms: number) => {
    t.mock.timers.tick(ms);
    await flushPromises();
  };
  return { at, h, wait, ...hook };
}

test("changes go out once, a moment after the last one (BUG 490)", async (t) => {
  const p = page(t);
  for (let i = 0; i < 5; i++) {
    p.sendLater();
    await p.wait(500);
  }
  assert.equal(p.at.sent, 0);
  await p.wait(2_000);
  assert.equal(p.at.sent, 1);
  p.h.unmount();
  assert.equal(p.at.sent, 1, "nothing is left to send");
});

test("closing the page sends what still waits", async (t) => {
  const p = page(t);
  p.sendLater();
  p.h.unmount();
  assert.equal(p.at.sent, 1);
  await p.wait(5_000);
  assert.equal(p.at.sent, 1);
});

test("without a connection it is quiet while typing and goes out at the close", async (t) => {
  const p = page(t);
  p.at.offline = true;
  p.sendLater();
  await p.wait(2_000);
  assert.deepEqual([p.at.sent, p.at.told], [1, 0]);
  p.at.offline = false;
  p.h.unmount();
  assert.equal(p.at.sent, 2);
});

test("a change that is sent at once takes the waiting ones along", async (t) => {
  const p = page(t);
  p.sendLater();
  p.sendNow();
  await p.wait(5_000);
  p.h.unmount();
  assert.equal(p.at.sent, 1);
});

test("nothing is sent for the next person or without a sign-in", async (t) => {
  const p = page(t);
  p.sendLater();
  p.at.owner = "ben";
  await p.wait(2_000);
  p.h.unmount();
  assert.equal(p.at.sent, 0);
  p.at.owner = null;
  p.sendLater();
  p.sendNow();
  await p.wait(2_000);
  assert.equal(p.at.sent, 0);
});

test("adding, taking off, name and description all ask for it", () => {
  const code = readFileSync("src/views/collections/community-editor.tsx", "utf8");
  for (const change of [
    "toggleInCollection(id, hit);",
    "removeFromCollection(id, item.id);",
    "renameCollection(id, e.target.value);",
    "setCollectionDescription(id, e.target.value);",
  ])
    assert.match(code.split(change)[1] ?? "", /^\s*sendLater\(\);/, change);
});

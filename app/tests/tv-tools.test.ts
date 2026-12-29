import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

type Sent = { c: string; n?: number; text?: string };

/** The Android side: `answer` gets each message and may reply through `say`. */
async function tools(t: TestContext, answer: (m: Sent, say: (m: object) => void) => void) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent: Sent[] = [];
  const port = {
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage(text: string) {
      const m = JSON.parse(text) as Sent;
      sent.push(m);
      answer(m, (reply) => port.onmessage?.({ data: JSON.stringify(reply) }));
    },
  };
  const { window } = globalThis;
  Object.assign(globalThis, { window: { HarborTools: port } });
  t.after(() => Object.assign(globalThis, { window }));
  const lib = (await import(
    `../src/lib/android-tv/tools.ts?${Math.random()}`
  )) as typeof import("../src/lib/android-tv/tools.ts");
  return { lib, sent, port };
}
const settled = async <T>(work: Promise<T>): Promise<T | "waiting"> => {
  await new Promise((done) => setImmediate(done));
  return Promise.race([work, new Promise<"waiting">((done) => setImmediate(done, "waiting"))]);
};

test("a backup that Android never answers for ends as not saved", async (t) => {
  const { lib } = await tools(t, () => {});
  const saving = lib.saveToDownloads("a", "b");
  const reading = lib.readSavedFile("1");
  assert.equal(await settled(saving), "waiting");
  t.mock.timers.tick(30_000);
  assert.equal(await settled(saving), false);
  assert.equal(await settled(reading), "");
});

test("two backups at once each get their own answer, and a late one goes to nobody", async (t) => {
  const waiting: { m: Sent; say: (m: object) => void }[] = [];
  const { lib } = await tools(t, (m, say) => {
    if (m.c === "file-save") waiting.push({ m, say });
  });
  const one = lib.saveToDownloads("a", "b");
  const two = lib.saveToDownloads("c", "d");
  waiting[1].say({ t: "file-saved", ok: true, n: waiting[1].m.n });
  waiting[0].say({ t: "file-saved", ok: false, n: waiting[0].m.n });
  assert.equal(await settled(one), false);
  assert.equal(await settled(two), true);
  const slow = lib.saveToDownloads("e", "f");
  t.mock.timers.tick(30_000);
  assert.equal(await settled(slow), false);
  const next = lib.saveToDownloads("g", "h");
  waiting[2].say({ t: "file-saved", ok: true, n: waiting[2].m.n });
  assert.equal(await settled(next), "waiting");
  waiting[3].say({ t: "file-saved", ok: false, n: waiting[3].m.n });
  assert.equal(await settled(next), false);
});

test("Pier is only let go once nothing new started for a moment", async (t) => {
  const { lib, sent } = await tools(t, () => {});
  const said = () => sent.filter((m) => m.c === "keep" || m.c === "letgo").map((m) => m.text ?? m.c);
  lib.keepRunning("Downloading");
  lib.keepRunning(null);
  assert.deepEqual(said(), ["Downloading"]);
  t.mock.timers.tick(1_000);
  lib.keepRunning("Recording");
  t.mock.timers.tick(10_000);
  assert.deepEqual(said(), ["Downloading", "Recording"]);
  lib.keepRunning(null);
  t.mock.timers.tick(2_000);
  assert.deepEqual(said(), ["Downloading", "Recording", "letgo"]);
});

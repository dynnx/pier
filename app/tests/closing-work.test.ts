import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { beforeClosing, finishClosingWork } from "../src/lib/closing-work.ts";

test("closing waits for what is still being written", async () => {
  let written = false;
  const off = beforeClosing(async () => {
    await new Promise((done) => setTimeout(done, 40));
    written = true;
  });
  const broken = beforeClosing(() => {
    throw new Error("no room");
  });
  await finishClosingWork();
  assert.ok(written, "also when something else fails");

  written = false;
  off();
  broken();
  await finishClosingWork();
  assert.ok(!written, "nothing is asked of a game that is over");
});

test("closing never hangs on something that does not answer", { timeout: 5000 }, async () => {
  const off = beforeClosing(() => new Promise(() => {}));
  const start = performance.now();
  await finishClosingWork();
  off();
  assert.ok(performance.now() - start < 1150, "the native side closes after 1.2 s");
});

test("the app waits for it before it says that it is done", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const closing = app.slice(app.indexOf('listen("harbor://app-closing"'));
  const waits = closing.indexOf("finishClosingWork()");
  assert.ok(waits > 0 && waits < closing.indexOf('invoke("harbor_flush_done")'));
});

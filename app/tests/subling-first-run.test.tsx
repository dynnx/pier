// The welcome of a new Pier: only a yes to learning turns Subling on.
import assert from "node:assert/strict";
import test from "node:test";
import { click, find, openFirstRun, pause, press, saved } from "./helpers/first-run-dom.tsx";
import { sublingShown } from "../src/lib/subling/shown.ts";

const subling = () => {
  const now = saved();
  return { on: now.sublingInPlayer, shown: sublingShown(now) };
};
const OFF = { on: false, shown: false };
test("skipped on the first page: off", async () => {
  const { seen, unmount } = await openFirstRun();
  try {
    await click(find("[data-first-run-skip]"));
    await pause(750);
    assert.equal(seen.done, 1);
    assert.deepEqual(subling(), OFF);
  } finally {
    await unmount();
  }
});

test("just watching, or closed at the question: off", async () => {
  const { unmount } = await openFirstRun();
  try {
    await click(find("[data-first-run-start]"));
    await click(find("[data-first-run-next]"));
    await pause(60);
    assert.deepEqual(subling(), OFF);
    assert.ok(document.activeElement === find("[data-first-run-just]"));
    await press("Enter");
    await pause(420);
    assert.deepEqual(subling(), OFF);
  } finally {
    await unmount();
  }
});

test("learning a language: on", async () => {
  const { unmount } = await openFirstRun();
  try {
    await click(find("[data-first-run-start]"));
    await click(find("[data-first-run-next]"));
    await pause(60);
    await click(find("[data-first-run-learning]"));
    await pause(300);
    assert.deepEqual(subling(), OFF, "still looking at the languages");
    await click(find("[data-first-run-next]"));
    await pause(420);
    assert.deepEqual(subling(), { on: true, shown: true });
  } finally {
    await unmount();
  }
});

test("somebody who had Pier and sees the welcome again keeps it", async () => {
  const { unmount } = await openFirstRun({ sublingInPlayer: true });
  try {
    await click(find("[data-first-run-skip]"));
    await pause(750);
    assert.equal(subling().on, true);
  } finally {
    await unmount();
  }
});

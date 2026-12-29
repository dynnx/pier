// Live TV asked with a system box: the window's X was dead until an answer, and it outlived the channel.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";
import { act, renderElement } from "./helpers/picker-dom";

let boxes = 0;
window.confirm = () => (boxes++, true);
const { PlayerQuestionCard } = await import("../src/components/player/player-question-card.tsx");
const { askInPlayer } = await import("../src/lib/player/player-question.ts");
const { openLeaveConfirm, closeLeaveConfirm } = await import("../src/lib/player/leave-confirm.ts");
const { askLiveSubtitles, mayDownloadSpeech } = await import("../src/lib/subling/made-texts.ts");
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const card = () => document.querySelector<HTMLElement>("[data-player-question]");
const button = (name: string) =>
  [...card()!.querySelectorAll("button")].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent) === name,
  )!;
const key = (name: string) =>
  act(() => {
    const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(event);
  });
type Shown = { channel?: string; child?: boolean; hidden?: boolean };
const show = (more: Shown = {}) =>
  renderElement(<PlayerQuestionCard channel="a" child={false} hidden={false} {...more} />);
/** What the player itself gets of the keys. */
const heard: string[] = [];
const player = (event: KeyboardEvent) => void heard.push(event.key);
window.addEventListener("keydown", player);
afterEach(() => {
  heard.length = 0;
  closeLeaveConfirm();
  assert.equal(boxes, 0, "never a system box");
});
/** Asks, and tells what came of it: "open" while there is no answer. */
async function ask<T>(question: () => Promise<T>) {
  const got: { answer: T | "open" } = { answer: "open" };
  await act(() => void question().then((answer) => (got.answer = answer)));
  return got;
}
const live = (more = {}) => askLiveSubtitles({ ok: true, installed: false, ...more }, "en");

test("asked in the player, with the size, and only a yes is one", async () => {
  const { unmount } = await show();
  const first = await ask(() => live({ megabytes: 190 }));
  assert.match(card()!.textContent!, /always\?.*190 MB/);
  assert.equal(card()!.getAttribute("role"), "dialog");
  assert.equal(card()!.getAttribute("aria-modal"), null);
  assert.doesNotMatch(card()!.parentElement!.className, /inset-0/, "the player's own X stays free");
  await act(() => button("No").click());
  assert.deepEqual([first.answer, card()], [false, null]);
  const mac = await ask(() => live());
  assert.match(card()!.textContent!, /up to a few hundred MB/);
  await act(() => button("Not now").click());
  assert.equal(mac.answer, null);
  const again = await ask(() => live());
  await act(() => button("Turn on").click());
  assert.equal(again.answer, true);
  assert.equal(await mayDownloadSpeech("en", false), true, "the download was in that question");
  await unmount();
});

test("gone with the channel, the player and a child's profile, without an answer", async () => {
  const { useState } = await import("react");
  let change = (_: Shown) => {};
  function Player() {
    const [now, set] = useState<Shown>({});
    change = set;
    return <PlayerQuestionCard channel="a" child={false} hidden={false} {...now} />;
  }
  const { unmount } = await renderElement(<Player />);
  for (const next of [{ channel: "b" }, { channel: "b", child: true }]) {
    const asked = await ask(() => live());
    assert.ok(card());
    await act(() => change(next));
    assert.deepEqual([asked.answer, card()], [null, null]);
  }
  const last = await ask(() => live());
  await unmount();
  assert.equal(last.answer, null);
  assert.equal(
    (await ask(() => live())).answer,
    null,
    "no player to show it: no answer, no download",
  );
  assert.equal(await mayDownloadSpeech("fr", true), false);
});

test("with keys, a remote and a controller", async () => {
  const { unmount } = await show();
  for (const [keys, answer] of [
    [["Escape"], null],
    [["Enter"], null],
    [[" "], null],
    [["ArrowLeft", "Enter"], false],
    [["ArrowLeft", "ArrowLeft", " "], true],
    [["ArrowLeft", "ArrowRight", "Enter"], null],
  ] as const) {
    const asked = await ask(() => live());
    assert.equal(
      document.activeElement,
      button("Not now"),
      "a key pressed too late allows nothing",
    );
    for (const one of keys) await key(one);
    assert.deepEqual([asked.answer, card()], [answer, null], keys.join());
  }
  assert.deepEqual(heard, [], "the player doesn't pause, seek or close on them");
  // The controller's keys go to the window while the player's controls are away.
  const pad = await ask(() => live());
  await act(() =>
    window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", cancelable: true })),
  );
  assert.equal(pad.answer, null);
  // With the remote's navigation on, that one moves the focus, and one press is one step.
  const remote = await ask(() => live());
  const pressed = new KeyboardEvent("keydown", {
    key: "ArrowLeft",
    bubbles: true,
    cancelable: true,
  });
  pressed.preventDefault();
  await act(() => (button("No").focus(), window.dispatchEvent(pressed)));
  assert.equal(document.activeElement, button("No"));
  await key("Enter");
  assert.equal(remote.answer, false);
  heard.length = 0;
  await ask(() => live());
  await key("ArrowUp");
  await key("m");
  assert.deepEqual(heard, ["ArrowUp", "m"], "every other key is the player's");
  await unmount();
});

test("someone who types goes on typing", async () => {
  const field = document.body.appendChild(document.createElement("input"));
  const { unmount } = await show();
  field.focus();
  const asked = await ask(() => live());
  assert.equal(document.activeElement, field);
  for (const one of [" ", "Enter", "ArrowLeft", "Escape"]) await key(one);
  assert.equal(asked.answer, "open");
  await unmount();
  field.remove();
});

test("never with the question whether to leave, or another one of the player", async () => {
  const { unmount } = await show();
  const asked = await ask(() => live());
  await act(() => openLeaveConfirm(() => {}));
  assert.equal(card(), null);
  await key("Escape");
  assert.deepEqual([asked.answer, heard], ["open", ["Escape"]]);
  await act(() => closeLeaveConfirm());
  assert.ok(card(), "back when the person stays");
  await unmount();
  const hidden = await show({ hidden: true });
  await ask(() => live());
  assert.equal(card(), null);
  await hidden.unmount();
});

test("the newer question takes the place of the one before", async () => {
  const { unmount } = await show();
  const first = await ask(() => live());
  const second = await ask(() => askInPlayer({ text: "Mark 5 words?", yes: "Yes" }));
  assert.equal(first.answer, null);
  assert.equal(card()!.textContent, "Mark 5 words?Yes");
  await act(() => button("Yes").click());
  assert.equal(second.answer, true);
  await unmount();
});

test("nothing under the player's subtitles opens a system box of its own", () => {
  assert.doesNotMatch(read("src/lib/subling/made-texts.ts"), /confirmDialog/);
  assert.match(read("src/components/player/subling-layer.tsx"), /<PlayerQuestionCard/);
  assert.match(
    read("src/views/player.tsx"),
    /questionOpen: !!\(stillPrompt \|\| sourceFailure \|\| homeQuestion\)/,
  );
});

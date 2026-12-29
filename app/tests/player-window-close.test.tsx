import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom";
import { playbackParams, playbackPersistenceHarness } from "./helpers/playback-persistence-harness.ts";

const sent: string[] = [];
Object.assign(window, {
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 1,
    invoke: async (cmd: string) => {
      sent.push(cmd);
      return false;
    },
  },
});
const { WindowButtonsOverQuestion } =
  await import("../src/components/player/window-buttons-over-question.tsx");
const { openLeaveConfirm, closeLeaveConfirm, getLeaveConfirm } =
  await import("../src/lib/player/leave-confirm.ts");
const { finishClosingWork } = await import("../src/lib/closing-work.ts");
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const x = () => document.querySelector<HTMLElement>("[data-harbor-window-close]");

test("the window can be closed while the player asks whether to leave", async () => {
  let film = 0;
  const { unmount } = await renderElement(
    <div onClick={() => film++}>
      <WindowButtonsOverQuestion open={false} />
    </div>,
  );
  assert.equal(x(), null, "the player has its own without a question");
  await act(() => openLeaveConfirm(() => {}));
  assert.ok(x());
  await act(() => x()!.click());
  assert.ok(sent.includes("plugin:window|close"), sent.join());
  assert.equal(getLeaveConfirm().open, true, "it closes Pier, not only the question");
  assert.equal(film, 0, "the film below is not pressed");
  await act(() => closeLeaveConfirm());
  assert.equal(x(), null);
  await unmount();
});

test("they lie above every question of the player", () => {
  const above = Number(
    /z-\[(\d+)\]/.exec(read("src/components/player/window-buttons-over-question.tsx"))![1],
  );
  for (const file of [
    "src/components/player/leave-confirm-modal.tsx",
    "src/views/player/still-watching-prompt.tsx",
    "src/views/player/source-error-card.tsx",
    "src/views/player/home-question-card.tsx",
  ])
    for (const [, z] of read(file).matchAll(/inset-0 z-\[(\d+)\]/g)) assert.ok(above > Number(z), file);
  const player = read("src/views/player.tsx");
  assert.match(player, /<WindowButtonsOverQuestion\s+open=\{!!\(stillPrompt \|\| sourceFailure \|\| homeQuestion\)\}/);
});

test("closing Pier saves the place in the film", async () => {
  const h = playbackPersistenceHarness();
  const p = playbackParams();
  h.render(p);
  h.render({ ...p, snap: { ...p.snap, status: "playing", positionSec: 600, durationSec: 3600 } });
  h.clock(603);
  const before = h.writes.length;
  await finishClosingWork();
  assert.equal(h.writes.length, before + 1);
  assert.equal(h.writes.at(-1)?.[1], 603000);
  h.unmount();
  const after = h.writes.length;
  await finishClosingWork();
  assert.equal(h.writes.length, after, "a player that is gone saves nothing");
  const closing = read("src/App.tsx").split('listen("harbor://app-closing"')[1]!;
  const written = closing.indexOf("flushDurableStore()");
  assert.ok(closing.indexOf("finishClosingWork()") < Math.min(written, closing.indexOf("flushCloudSync()")));
});

test("a step that hangs can't keep Pier open for 8 seconds after the window is closed", () => {
  const lib = read("src-tauri/src/lib.rs");
  const seconds = (name: string) =>
    Number(new RegExp(`${name}: std::time::Duration =\\s+std::time::Duration::from_secs\\((\\d+)\\)`).exec(lib)?.[1]);
  assert.ok(seconds("CLOSE_DEADLINE") <= 6);
  assert.ok(seconds("TEARDOWN_DEADLINE") < seconds("CLOSE_DEADLINE"));
  const close = lib.slice(lib.indexOf("WindowEvent::CloseRequested { api, .. } => {"));
  const watched = close.indexOf("end_process_after(");
  assert.ok(watched > 0 && watched < close.indexOf("w.destroy()"), "it counts before the window goes");
});

import assert from "node:assert/strict";
import test from "node:test";
import { act } from "./helpers/picker-dom";

const { createRoot } = await import("react-dom/client");
const { SettingsProvider } = await import("../src/lib/settings");
const { enterBigPicture, exitBigPicture } = await import("../src/lib/big-picture");
const { ConfirmActionModal } = await import("../src/components/confirm-action-modal");
const { runBpBack } = await import("../src/views/big-picture/bp-back");
const { chooseAction, confirmAction } = await import("../src/lib/confirm-action");

test("two answers, and closing is neither of them", async () => {
  const root = createRoot(document.getElementById("root")!);
  await act(() =>
    root.render(
      <SettingsProvider>
        <ConfirmActionModal />
      </SettingsProvider>,
    ),
  );
  const ask = async (label: string | null, refuseLabel: string | undefined, choose = true) => {
    const options = { title: "Delete?", message: "Now", confirmLabel: "Delete", refuseLabel };
    let answer!: Promise<boolean | null>;
    await act(() => void (answer = (choose ? chooseAction : confirmAction)(options)));
    const buttons = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")];
    await act(() => {
      if (label) buttons.find((one) => one.textContent === label)!.click();
      else
        document
          .querySelector("[data-harbor-modal]")!
          .dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
    });
    return answer;
  };
  assert.equal(await ask("Delete", "Keep"), true);
  assert.equal(await ask("Keep", "Keep"), false);
  assert.equal(await ask(null, "Keep"), null);
  // The questions from before still get a plain no.
  assert.equal(await ask("Cancel", undefined, false), false);
  assert.equal(await ask(null, undefined, false), false);
  // Big Picture lies over that dialog, so there it is one a remote can use.
  const tv = document.body.appendChild(document.createElement("div"));
  tv.dataset.bpRoot = "";
  await act(() => enterBigPicture());
  assert.equal(await ask("Keep", "Keep"), false);
  assert.equal(await ask("Delete", "Keep"), true);
  let answer!: Promise<boolean | null>;
  await act(
    () => void (answer = chooseAction({ title: "Delete?", message: "Now", confirmLabel: "Yes" })),
  );
  assert.ok(tv.querySelector("[data-bp-dialog]"));
  await act(() => void runBpBack());
  assert.equal(await answer, null);
  await act(() => exitBigPicture());
  await act(() => root.unmount());
});

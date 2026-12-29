import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom";

const { useState } = await import("react");
const { BpHintBar } = await import("../src/views/big-picture/bp-hint-bar");
const { useBpIntro } = await import("../src/views/big-picture/use-bp-intro");
const wait = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));
const press = (key: string) =>
  act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
const hinted = () => /Home/.test(document.querySelector("[data-bp-hints]")!.textContent!);

test("the Home hint goes while a dialog of a page or a text field has the keys", async () => {
  const Shell = ({ dialog }: { dialog?: boolean }) => (
    <div data-bp-root>
      <button id="tile" />
      <input id="field" />
      {dialog && (
        <div data-bp-dialog>
          <button id="choice" />
        </div>
      )}
      <BpHintBar actions={["select"]} jump />
    </div>
  );
  let show: (on: boolean) => void = () => {};

  const Page = () => {
    const [on, setOn] = useState(false);
    show = setOn;
    return <Shell dialog={on} />;
  };
  const at = async (id: string) => {
    await act(() => document.getElementById(id)!.focus());
    await wait(40);
  };
  const { unmount } = await renderElement(<Page />);
  await at("tile");
  assert.equal(hinted(), true);
  await at("field");
  assert.equal(hinted(), false, "Home moves the cursor of a text field");
  await at("tile");
  assert.equal(hinted(), true);
  await act(() => show(true));
  await at("choice");
  assert.equal(hinted(), false, "a dialog keeps the ring");
  await act(() => show(false));
  await at("tile");
  assert.equal(hinted(), true);
  await unmount();
});

for (const [when, delay] of [
  ["over the opening picture", 0],
  ["while the opening picture fades", 200],
] as const)
  test(`a Home press ${when} still opens the menu`, async () => {
    let up = true;
    const menu: string[] = [];
    // Stands in for the shell, whose keys are off until the picture is gone.
    const Shell = () => {
      const phase = useBpIntro(true, false);
      up = phase !== "done";
      return <p>{phase}</p>;
    };
    const { unmount } = await renderElement(<Shell />);
    const hear = (e: KeyboardEvent) => void (!up && menu.push(e.key));
    window.addEventListener("keydown", hear);
    if (delay) {
      await act(() => window.dispatchEvent(new MouseEvent("pointerdown")));
      await wait(delay);
      assert.match(document.body.textContent!, /leaving/);
    }
    await press("Home");
    await wait(900);
    await wait(80);
    assert.match(document.body.textContent!, /done/);
    assert.deepEqual(menu, ["Home"]);
    window.removeEventListener("keydown", hear);
    await unmount();
  });

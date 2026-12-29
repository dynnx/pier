import assert from "node:assert/strict";
import test from "node:test";
import { useState } from "react";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const { ModalShell } = await import("../src/components/modal-shell.tsx");
const { Drawer } = await import("../src/components/studio/overlay.tsx");

type Kind = "dialog" | "drawer";
const focused = () => document.activeElement?.id ?? "";
const byId = (id: string) => document.getElementById(id) as HTMLElement;
const click = (id: string) => act(async () => byId(id).click());

async function tab(shiftKey = false) {
  const event = new KeyboardEvent("keydown", {
    key: "Tab",
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => void document.activeElement!.dispatchEvent(event));
  return event.defaultPrevented;
}

function Page({ kind, field, empty }: { kind: Kind; field?: boolean; empty?: boolean }) {
  const [open, setOpen] = useState(false);
  const [nested, setNested] = useState(false);
  const close = () => setOpen(false);
  const body = empty ? (
    <p>Nothing to press</p>
  ) : (
    <>
      <button id="first" onClick={() => setNested(true)} />
      <button id="off" disabled />
      {field && <input id="field" autoFocus />}
      <button id="last" onClick={close} />
    </>
  );
  return (
    <>
      <button id="opener" onClick={() => setOpen(true)} />
      <button id="behind" />
      {kind === "drawer" ? (
        <Drawer open={open} onClose={close}>
          {body}
        </Drawer>
      ) : (
        open && (
          <ModalShell closing={false} onDismiss={close}>
            {body}
          </ModalShell>
        )
      )}
      {nested && (
        <ModalShell closing={false} onDismiss={() => setNested(false)}>
          <button id="inner" onClick={() => setNested(false)} />
        </ModalShell>
      )}
    </>
  );
}

async function opened(props: Parameters<typeof Page>[0]) {
  const page = await renderElement(<Page {...props} />);
  byId("opener").focus();
  await click("opener");
  return page;
}

for (const kind of ["dialog", "drawer"] as const) {
  test(`a ${kind} takes focus, keeps Tab inside, and gives focus back`, async () => {
    const page = await opened({ kind });
    assert.equal(document.activeElement?.getAttribute("role"), "dialog");
    await tab();
    assert.equal(focused(), "first");
    assert.equal(await tab(), false, "between the ends the browser moves focus itself");
    byId("last").focus();
    await tab();
    assert.equal(focused(), "first");
    await tab(true);
    assert.equal(focused(), "last");
    byId("behind").focus();
    await tab();
    assert.equal(focused(), "first");
    byId("last").focus();
    await click("last");
    assert.equal(focused(), "opener");
    await page.unmount();
  });

  test(`a field that takes focus itself keeps it in a ${kind}`, async () => {
    const page = await opened({ kind, field: true });
    assert.equal(focused(), "field");
    await click("last");
    assert.equal(focused(), "opener");
    await page.unmount();
  });
}

test("a dialog on top of another has the keyboard until it closes", async () => {
  const page = await opened({ kind: "dialog" });
  byId("first").focus();
  await click("first");
  await tab();
  assert.equal(focused(), "inner");
  await tab();
  assert.equal(focused(), "inner");
  await click("inner");
  assert.equal(focused(), "first");
  await page.unmount();
});

test("Tab stays in a dialog with nothing to press", async () => {
  const page = await opened({ kind: "dialog", empty: true });
  assert.equal(await tab(), true);
  assert.equal(document.activeElement?.getAttribute("role"), "dialog");
  await page.unmount();
});

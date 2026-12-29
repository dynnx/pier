import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { ParentalPinModal } = await import("../src/components/parental-pin-modal.tsx");
const { PinEntry } = await import("../src/components/profile-picker/pin-entry.tsx");
const act = React.act;

const pause = () => new Promise((done) => setTimeout(done, 20));
const keys = () =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) =>
    /^\d$/.test(b.textContent ?? ""),
  );

/** A PIN of 2468 that has to wait after the first wrong one. */
function check() {
  let until = 0;
  const tried: string[] = [];
  const verify = Object.assign(
    async (pin: string) => {
      tried.push(pin);
      if (pin === "2468") return true;
      until = Date.now() + 75_000;
      return false;
    },
    { wait: () => Math.max(0, until - Date.now()) },
  );
  return { verify, tried, over: () => (until = 0) };
}

async function press(pin: string) {
  for (const digit of pin)
    await act(async () => {
      keys()
        .find((key) => key.textContent === digit)!
        .click();
      await pause();
    });
}

for (const name of ["window", "picker"] as const) {
  test(`the PIN ${name} says how long to wait and takes no digits until then`, async () => {
    const root = createRoot(document.getElementById("root")!);
    const { verify, tried, over } = check();
    let opened = 0;
    const open = () => void (opened += 1);
    const none = () => {};
    await act(async () =>
      root.render(
        name === "window" ? (
          <ParentalPinModal
            mode={{ kind: "unlock", onUnlock: open, onCancel: none }}
            verify={verify}
          />
        ) : (
          <PinEntry
            title="Alex"
            subtitle=""
            mode="verify"
            verify={verify}
            onComplete={open}
            onBack={none}
          />
        ),
      ),
    );
    try {
      await press("1111");
      assert.match(document.body.textContent ?? "", /1:1[45]/);
      assert.ok(keys().every((key) => key.disabled));
      await press("2468");
      assert.deepEqual(tried, ["1111"]);
      over();
      await act(async () => new Promise((done) => setTimeout(done, 600)));
      await press("2468");
      assert.equal(opened, 1);
    } finally {
      await act(async () => root.unmount());
    }
  });
}

test("the second click of a double click leaves the PIN window open, and the focus goes back after it", async () => {
  const root = createRoot(document.getElementById("root")!);
  function Page() {
    const [open, setOpen] = React.useState(false);
    return (
      <>
        <button id="menu" onClick={() => setOpen(true)}>
          menu
        </button>
        {open && (
          <ParentalPinModal
            mode={{ kind: "unlock", onUnlock() {}, onCancel: () => setOpen(false) }}
            verify={async () => false}
          />
        )}
      </>
    );
  }
  await act(async () => root.render(<Page />));
  const click = (target: Element, detail: number) =>
    act(async () => {
      target.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
    });
  try {
    const menu = document.querySelector<HTMLElement>("#menu")!;
    const window_ = () => document.querySelector('[role="dialog"]');
    menu.focus();
    await click(menu, 1);
    assert.notEqual(document.activeElement, menu);
    await click(window_()!.parentElement!, 2);
    assert.ok(window_());
    await click(window_()!.parentElement!, 1);
    assert.equal(window_(), null);
    assert.equal(document.activeElement, menu);
  } finally {
    await act(async () => root.unmount());
  }
});

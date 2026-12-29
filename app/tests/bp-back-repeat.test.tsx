import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM, VirtualConsole } from "jsdom";

// Listener errors are swallowed by jsdom; collect them so a broken handler fails the test.
const pageErrors: unknown[] = [];
const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (error) => pageErrors.push(error));
const dom = new JSDOM('<div id="root"></div>', {
  url: "https://fixture.invalid",
  pretendToBeVisual: true,
  virtualConsole,
});
const w = dom.window;
Object.assign(globalThis, {
  window: w,
  document: w.document,
  Element: w.Element,
  Node: w.Node,
  HTMLElement: w.HTMLElement,
  HTMLInputElement: w.HTMLInputElement,
  KeyboardEvent: w.KeyboardEvent,
  CustomEvent: w.CustomEvent,
  MutationObserver: w.MutationObserver,
  localStorage: w.localStorage,
  getComputedStyle: w.getComputedStyle.bind(w),
  requestAnimationFrame: w.requestAnimationFrame.bind(w),
  cancelAnimationFrame: w.cancelAnimationFrame.bind(w),
  IS_REACT_ACT_ENVIRONMENT: true,
});

// After the page exists: React looks for one while it loads.
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { useBpFocusRoot } = await import("../src/views/big-picture/use-bp-focus.ts");

const press = (key: string, repeat = false, target: EventTarget = document.body) => {
  const event = new w.KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true });
  act(() => void target.dispatchEvent(event));
  return event;
};

for (const key of ["Escape", "Backspace"]) {
  test(`holding ${key} on the TV screens leaves one page, not several`, async () => {
    let page = 3;
    function Pages() {
      const rootRef = React.useRef<HTMLDivElement>(null);
      const [at, setAt] = React.useState(page);
      useBpFocusRoot({
        rootRef,
        enabled: true,
        routeKey: `page-${at}`,
        onBack: () => setAt((page -= 1)),
      });
      return (
        <div ref={rootRef}>
          <button>{at}</button>
          <input />
        </div>
      );
    }
    const root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<Pages />));
    try {
      press(key);
      assert.equal(page, 2);
      for (let i = 0; i < 20; i++)
        assert.equal(press(key, true).defaultPrevented, true, "a held key goes nowhere else");
      assert.equal(page, 2, "holding the key left more pages");
      press(key);
      assert.equal(page, 1, "a new press goes back again");

      // Holding Backspace while typing still takes letters away: the field gets every repeat.
      const field = document.querySelector("input")!;
      act(() => field.focus());
      if (key === "Backspace") assert.equal(press(key, true, field).defaultPrevented, false);
      assert.deepEqual(pageErrors, []);
    } finally {
      await act(async () => root.unmount());
    }
  });
}

import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";
import * as React from "react";

const { SpeedMenu } = await import("../src/components/player/transport/speed-menu.tsx");

// BUG 472: the controls stayed over the picture, as nobody said that the menu was closed.
test("a menu that goes away while it is open says that it is closed", async () => {
  const said: boolean[] = [];
  let setShown!: (shown: boolean) => void;
  function Bar() {
    const [shown, set] = React.useState(true);
    setShown = set;
    const [, again] = React.useState(0);
    return shown ? (
      <SpeedMenu
        rate={1}
        onRate={() => {}}
        onOpenChange={(open) => {
          said.push(open);
          if (said.length < 4) again((n) => n + 1);
        }}
      />
    ) : null;
  }
  const page = await renderElement(<Bar />);
  await act(() => document.querySelector("button")!.click());
  assert.equal(said.at(-1), true);
  await act(() => setShown(false));
  assert.equal(said.at(-1), false);
  const before = said.length;
  await act(() => setShown(true));
  assert.equal(said.at(-1), false);
  await act(() => setShown(false));
  assert.ok(said.slice(before).every((open) => !open));
  await page.unmount();
});

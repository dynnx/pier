import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";
import * as React from "react";
import type { PlayerCapabilities, PlayerSnapshot } from "../src/lib/player/bridge.ts";

const { VolumeControl } = await import("../src/components/player/transport/volume-control.tsx");
const { StremioVolume } = await import("../src/components/player/transport/stremio-volume.tsx");

// BUG 473: from muted, one step up gave 5 % and that was kept.
for (const [name, Volume] of [
  ["Pier", VolumeControl],
  ["Stremio", StremioVolume],
] as const)
  test(`steps and the wheel go from the volume before it was muted (${name})`, async () => {
    const set: number[] = [];
    const page = await renderElement(
      <Volume
        snap={{ muted: true, volume: 0.6 } as PlayerSnapshot}
        capabilities={{ engine: "html5" } as PlayerCapabilities}
        onMute={() => {}}
        onVolume={(v) => set.push(v)}
        style="stepper"
      />,
    );
    const press = (label: string) =>
      act(() => document.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
    await press("Volume up");
    await press("Volume down");
    const wheel = new window.WheelEvent("wheel", { deltaY: -1, bubbles: true, cancelable: true });
    await act(() => document.querySelector("[aria-label='Volume up']")!.dispatchEvent(wheel));
    assert.deepEqual(set, [0.65, 0.55, 0.65]);
    await page.unmount();
  });

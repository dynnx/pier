import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";
import * as React from "react";

const { PlayerNavigationProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TraktProvider } = await import("../src/lib/trakt/provider.tsx");
const { SimklProvider } = await import("../src/lib/simkl/provider.tsx");
const { AnilistProvider } = await import("../src/lib/anilist/provider.tsx");
const { MalProvider } = await import("../src/lib/mal/provider.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { TransportStremio } =
  await import("../src/components/player/transport-stremio.tsx");

const none = () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
const snap = {
  status: "playing",
  positionSec: 5,
  durationSec: 100,
  rate: 1,
  volume: 1,
  muted: false,
  subDelaySec: 0,
  audioDelaySec: 0,
  audioTracks: [],
  subtitleTracks: [],
  chapters: [],
  bufferedSec: 0,
};
const buttons = () => [
  ...document.querySelectorAll<HTMLButtonElement>("button"),
];
const wheel = () =>
  buttons().find((b) => b.getAttribute("aria-label") === "Settings");
const row = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("[role=menu] button")].find(
    (b) => b.textContent?.startsWith(name),
  );
const choice = () =>
  JSON.parse(localStorage.getItem("harbor.settings") ?? "{}").playerChromeTheme;

async function bar(crops: string[] = [], theme: object = { preset: "studio" }) {
  const props = new Proxy(
    {
      snap,
      capabilities: {},
      visible: true,
      engine: "mpv",
      title: "A film",
      cropMode: "fit",
      onCropMode: (id: string) => crops.push(id),
    } as Record<string, unknown>,
    {
      get: (o, k) =>
        k in o
          ? o[k as string]
          : typeof k === "string" && /^on[A-Z]/.test(k)
            ? none
            : undefined,
    },
  );
  const Bar = TransportStremio as unknown as (p: object) => React.ReactNode;
  const Inner = () => Bar(props);
  return renderElement(
    <AuthProvider>
      <TraktProvider>
        <SimklProvider>
          <AnilistProvider>
            <MalProvider>
              <TogetherProvider>
                <PlayerNavigationProvider
                  value={{ openMeta: none, exitPlayer: none } as never}
                >
                  <Inner />
                </PlayerNavigationProvider>
              </TogetherProvider>
            </MalProvider>
          </AnilistProvider>
        </SimklProvider>
      </TraktProvider>
    </AuthProvider>,
    {
      "harbor.settings": {
        theme,
        _studioDefaultV1: true,
        playerChromeTheme: "stremio",
      },
    },
  );
}

test("the Stremio bar keeps the wheel, and the wheel leads back to Pier's own bar", async () => {
  const page = await bar();
  assert.ok(wheel(), "no settings wheel in the Stremio bar");
  await act(() => wheel()!.click());
  assert.match(row("Player controls")!.textContent!, /Stremio/);
  await act(() => row("Player controls")!.click());
  await act(() => row("Studio")!.click());
  assert.equal(choice(), "auto");
  await page.unmount();
});

test("Fit, Fill and Stretch are in the wheel of the Stremio bar", async () => {
  const crops: string[] = [];
  const page = await bar(crops);
  await act(() => wheel()!.click());
  await act(() => row("Video")!.click());
  for (const name of ["Fit", "Fill", "Stretch"]) assert.ok(row(name), name);
  await act(() => row("Stretch")!.click());
  assert.deepEqual(crops, ["stretch"]);
  await page.unmount();
});

test("a look without a bar of its own offers Classic, not Studio", async () => {
  const page = await bar([], { preset: "nord", ownLayouts: true });
  await act(() => wheel()!.click());
  await act(() => row("Player controls")!.click());
  assert.equal(row("Studio"), undefined);
  await act(() => row("Classic")!.click());
  assert.equal(choice(), "default");
  await page.unmount();
});

// The parts around the bar keep looking for news, which would hold the test open.
test.after(() => setTimeout(() => process.exit(), 50));

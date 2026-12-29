import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new JSDOM('<div id="root"></div>', { url: "https://fixture.invalid" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Event: dom.window.Event,
  EventTarget: dom.window.EventTarget,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
  React,
});
const sent: { c: string; load?: number }[] = [];
const port = {
  postMessage: (message: string) => void sent.push(JSON.parse(message)),
  onmessage: null as ((event: { data: string }) => void) | null,
};
Object.assign(window, { HarborExo: port });
const loaded = () => sent.findLast((message) => message.c === "load")?.load;
const { createExoVideo } = await import("../src/lib/player/exo-video.ts");
const { useFilmRuns } = await import("../src/views/big-picture/bp-tv-keeper.tsx");

test("downloads wait for a film that runs, not for one that rests (BUG 366)", async (context) => {
  let runs: boolean | undefined;
  const Look = ({ open }: { open: boolean }) => ((runs = useFilmRuns(open)), null);
  const real = setTimeout;
  let later = () => {};
  context.mock.method(globalThis, "setTimeout", ((run: () => void, ms?: number) =>
    ms === 5000 ? ((later = run), real(() => {})) : real(run, ms)) as typeof setTimeout);
  const root = createRoot(document.getElementById("root")!);
  const show = (open: boolean) => act(async () => root.render(<Look open={open} />));
  await show(false);
  assert.equal(runs, false);
  await show(true);
  assert.equal(runs, true, "a film that opens");

  const video = createExoVideo();
  await act(async () => video.open({ url: "https://films.example/a.mkv", play: true }));
  const state = (play: boolean) =>
    act(async () =>
      port.onmessage!({
        data: JSON.stringify({
          load: loaded(),
          t: "state",
          pos: 9,
          dur: 99,
          buf: 9,
          play,
          state: 3,
        }),
      }),
    );
  await state(true);
  assert.equal(runs, true);
  await state(false);
  assert.equal(runs, true, "a short pause changes nothing");
  await act(async () => later());
  assert.equal(runs, false, "paused for a while, or behind the home screen");
  await state(true);
  assert.equal(runs, true, "goes on");
  await show(false);
  assert.equal(runs, false);
  await act(async () => root.unmount());
});

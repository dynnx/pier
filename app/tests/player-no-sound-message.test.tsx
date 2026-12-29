// "No sound" on a film whose audio format the player can't play (BUG 670). On the TV layout the
// player's own surface shows it above the title, so the layer below it must not.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, mount } from "./helpers/two-people.tsx";

registerHooks({
  resolve: (name, context, next) =>
    name.endsWith(".css?inline")
      ? { url: "data:text/javascript,export default ''", shortCircuit: true }
      : next(name.endsWith(".helpers") ? `${name}.ts` : name, context),
});
globalThis.self ??= window;
const canvas = new Proxy({}, { get: () => () => ({ data: [] }), set: () => true });
window.HTMLCanvasElement.prototype.getContext = () => canvas as never;
globalThis.ResizeObserver ??= globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

const { PanelsLayer } = await import("../src/views/player/panels-layer.tsx");
const { BpNoAudio } = await import("../src/views/big-picture/player/bp-no-audio.tsx");
const WORDS = "No sound: this player can't play this video's audio format.";
const buttons = () => [...document.querySelectorAll("button")].map((one) => one.textContent);

function layer(tenFoot: boolean, onUseMpv?: () => void) {
  const props = {
    tenFoot,
    engine: "html5",
    isSeriesPlayback: false,
    meta: { id: "tt1", type: "movie", name: "Film" },
    episodesCorner: "top-right",
    upNextButtonVisible: false,
    pendingResumeSec: null,
    showHeaderWarning: false,
    showNoAudioWarning: true,
    onUseMpv,
    onDismissNoAudio: () => {},
  };
  return <PanelsLayer {...(props as never as Parameters<typeof PanelsLayer>[0])} />;
}

test("a computer says it in plain words and offers the other player", async () => {
  let switched = 0;
  const close = await mount(layer(false, () => switched++));
  assert.match(document.body.textContent!, new RegExp(WORDS.replace(/[.?]/g, "\\$&")));
  const button = [...document.querySelectorAll("button")].find(
    (one) => one.textContent === "Switch player",
  )!;
  // An accent colour may be white or blue, so the button goes by the player's own pair.
  assert.match(button.className, /\bbg-ink\b.*\btext-canvas\b/);
  await act(async () => button.click());
  assert.equal(switched, 1);
  await close();
});

test("a browser, which has no other player, isn't offered one", async () => {
  const close = await mount(layer(false));
  assert.ok(document.body.textContent!.includes(WORDS));
  assert.ok(!buttons().includes("Switch player"));
  assert.ok(buttons().includes("Dismiss"));
  await close();
});

test("on the TV layout only the player's own surface says it, with buttons for the remote", async () => {
  let close = await mount(layer(true, () => {}));
  assert.ok(!document.body.textContent!.includes(WORDS));
  await close();
  let dismissed = 0;
  close = await mount(<BpNoAudio onSwitch={() => {}} onDismiss={() => dismissed++} />);
  const reached = [...document.querySelectorAll<HTMLElement>("[data-bp-focusable]")];
  assert.deepEqual(
    reached.map((one) => one.textContent),
    ["Switch player", "Dismiss"],
  );
  await act(async () => reached[1].click());
  assert.equal(dismissed, 1);
  await close();
});

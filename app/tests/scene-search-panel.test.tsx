import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><button id='before'>x</button><div id='app'></div>", {
  url: "http://localhost/",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
});
dom.window.HTMLElement.prototype.scrollIntoView = () => {};

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { SceneSearch } = await import("../src/views/player/scene-search.tsx");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { setPlaybackClock } = await import("../src/lib/player/playback-clock.ts");
const { setSceneJump } = await import("../src/lib/player/scene-search-state.ts");

const CUES = [
  { start: 20, end: 22, text: "Meet me at the lighthouse." },
  { start: 40, end: 42, text: "It is cold tonight." },
  { start: 3000, end: 3002, text: "The lighthouse was never empty." },
];

/** Plays from the start, a second at a time. */
const play = (to: number) =>
  React.act(async () => {
    for (let sec = 0; sec <= to; sec++) setPlaybackClock(sec, 0);
  });

async function show({ key = "", ...more }: Record<string, unknown> = {}) {
  localStorage.clear();
  if (key) localStorage.setItem("harbor.settings", JSON.stringify({ aiSearchKey: key }));
  setPlaybackClock(0, 0);
  const seeks: number[] = [];
  const opened: object[] = [];
  let closed = 0;
  let restarted = 0;
  const root = createRoot(document.querySelector("#app")!);
  const props = {
    open: true,
    onClose: () => void closed++,
    bridge: {
      getSelectedTrackCues: () => CUES,
      getSelectedTrackUrl: () => null,
      subscribe: (tell: (snap: object) => void) => {
        tell({ subtitleTracks: props.tracks });
        return () => {};
      },
    },
    src: { url: "http://127.0.0.1/a.mkv", meta: { id: "tt900", type: "movie", name: "Made up" } },
    imdbId: null,
    tracks: [{ id: "1", label: "English", lang: "en", kind: "subtitle", selected: true }],
    subDelaySec: 0,
    ready: true,
    resumeSec: null,
    acknowledgeResume: () => void restarted++,
    seekTo: (sec: number) => void seeks.push(sec),
    goToEpisode: (episode: object) => void opened.push(episode),
    watchedFor: () => false,
    child: false,
    ...more,
  };
  const render = (next: object = {}) =>
    React.act(async () => {
      Object.assign(props, next);
      root.render(
        <SettingsProvider>
          <ProfilesProvider>
            <SceneSearch {...(props as never)} />
          </ProfilesProvider>
        </SettingsProvider>,
      );
    });
  await render();
  const input = () => document.querySelector<HTMLInputElement>("input")!;
  return {
    seeks,
    opened,
    render,
    closed: () => closed,
    restarted: () => restarted,
    text: () => document.querySelector("#app")!.textContent ?? "",
    html: () => document.querySelector("#app")!.innerHTML,
    options: () => [...document.querySelectorAll<HTMLElement>("[role=option]")],
    type: (words: string) =>
      React.act(async () => {
        const set = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          "value",
        )!.set!;
        set.call(input(), words);
        input().dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      }),
    press: (key: string) =>
      React.act(async () => {
        input().dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
        );
      }),
    end: () => React.act(async () => root.unmount()),
  };
}

test("a line still to come is not in the page until asked for; then Enter jumps to it", async () => {
  const page = await show();
  try {
    await play(60);
    await page.type("lighthouse");
    assert.match(page.text(), /Meet me at the lighthouse/);
    assert.doesNotMatch(page.html(), /never empty/);
    assert.match(page.text(), /50:00/);
    await page.press("ArrowDown");
    await page.press("Enter");
    assert.match(page.text(), /never empty/);
    assert.deepEqual(page.seeks, []);
    await page.press("Enter");
    assert.deepEqual(page.seeks, [2999.5]);
  } finally {
    await page.end();
  }
});

test("jumping far ahead doesn't uncover what lies between", async () => {
  const page = await show();
  try {
    await React.act(async () => setPlaybackClock(5000, 0));
    await page.type("lighthouse");
    assert.doesNotMatch(page.html(), /never empty/);
  } finally {
    await page.end();
  }
});

test("the time follows the subtitle delay", async () => {
  const page = await show({ subDelaySec: 5 });
  try {
    await play(60);
    await page.type("meet");
    await page.press("Enter");
    assert.deepEqual(page.seeks, [24.5]);
  } finally {
    await page.end();
  }
});

test("Escape closes it and the keyboard goes back to where it was", async () => {
  const before = document.querySelector<HTMLElement>("#before")!;
  before.focus();
  const page = await show();
  assert.equal(document.activeElement, document.querySelector("input"));
  await page.press("Escape");
  assert.equal(page.closed(), 1);
  await page.render({ open: false });
  assert.equal(document.activeElement, before);
  await page.end();
});

test("a scene in another episode starts there, past the question where to go on", async () => {
  const page = await show({ open: false });
  try {
    setSceneJump({ shows: ["tt901"], season: 1, episode: 2, sec: 300 });
    const src = {
      url: "http://127.0.0.1/b.mkv",
      meta: { id: "tt901", type: "series", name: "Made up too" },
      episode: { season: 1, episode: 2 },
    };
    await page.render({ src, ready: false, resumeSec: 700 });
    assert.equal(page.restarted(), 1);
    await page.render({ ready: true, resumeSec: null });
    assert.deepEqual(page.seeks, [300]);
    await page.render({ ready: false });
    await page.render({ ready: true });
    assert.deepEqual(page.seeks, [300]);
  } finally {
    await page.end();
  }
});

test("a find over two lines stays covered until both were heard", async () => {
  const page = await show({
    bridge: {
      getSelectedTrackCues: () => [
        { start: 20, end: 22, text: "The man who" },
        { start: 23, end: 25, text: "burned the lighthouse." },
      ],
      getSelectedTrackUrl: () => null,
      subscribe: () => () => {},
    },
  });
  try {
    await play(20);
    await page.type("man burned lighthouse");
    assert.equal(page.options().length, 1);
    assert.doesNotMatch(page.html(), /burned the/);
    await play(24);
    assert.match(page.text(), /burned the/);
  } finally {
    await page.end();
  }
});

test("Enter never asks the AI by itself; choosing it does, and closing stops it", async () => {
  const asked: AbortSignal[] = [];
  const before = globalThis.fetch;
  globalThis.fetch = ((_: string, init: RequestInit) => {
    asked.push(init.signal!);
    return new Promise(() => {});
  }) as typeof fetch;
  const page = await show({ key: "made-up" });
  try {
    await page.type("zeppelin");
    assert.equal(page.options().length, 1);
    await page.press("Enter");
    assert.equal(asked.length, 0);
    await page.press("ArrowDown");
    await page.press("Enter");
    assert.equal(asked.length, 1);
    await page.render({ open: false });
    assert.ok(asked[0].aborted);
  } finally {
    await page.end();
    globalThis.fetch = before;
  }
});

test("a child is offered no AI, not even as a tip", async () => {
  const page = await show({ child: true });
  try {
    await page.type("zeppelin");
    assert.equal(page.options().length, 0);
    assert.doesNotMatch(page.text(), /AI/);
  } finally {
    await page.end();
  }
});

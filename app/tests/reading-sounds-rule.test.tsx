import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";
import * as React from "react";
import type { SoundWish } from "../src/lib/reading-sounds/player.ts";

const { createRoot } = await import("react-dom/client");
const { useReadingSound } = await import("../src/lib/reading-sounds/use-reading-sound.ts");
const { getReadingSoundPrefs, setReadingSoundPrefs } =
  await import("../src/lib/reading-sounds/prefs.ts");
const { setPlaybackStatus } = await import("../src/lib/player/playback-clock.ts");
const { markAmbientVideo } = await import("../src/lib/ambient-video.ts");

const { ReadingSoundDesk } = await import("../src/lib/reading-sounds/desk.ts");

/** A reader open on a page, and what was last asked of the sound. */
async function open(
  asked: SoundWish[] = [],
  through = new ReadingSoundDesk({ set: (wish) => void asked.push(wish), touched() {} }),
) {
  const layer = document.body.appendChild(document.createElement("div"));
  const root = createRoot(layer);
  function Reader({ aloud }: { aloud: boolean }) {
    const reader = React.useRef<HTMLDivElement>(null);
    useReadingSound({ readingAloud: aloud, reader, through });
    return <div ref={reader} />;
  }
  const show = (aloud = false) => React.act(async () => root.render(<Reader aloud={aloud} />));
  await show();
  return {
    asked,
    through,
    layer,
    aloud: show,
    pick: (patch: Parameters<typeof setReadingSoundPrefs>[0]) =>
      React.act(async () => setReadingSoundPrefs(patch)),
    heard: () => {
      const wish = asked.at(-1);
      return wish?.sound && !wish.hold ? wish.sound : null;
    },
    close: async () => {
      await React.act(async () => root.unmount());
      layer.remove();
    },
  };
}

function video(playing = true) {
  const element = document.body.appendChild(document.createElement("video"));
  const state = { paused: !playing };
  Object.defineProperty(element, "paused", { get: () => state.paused });
  return {
    element,
    set: (now: boolean) => {
      state.paused = !now;
      element.dispatchEvent(new Event(now ? "play" : "pause"));
    },
  };
}

test("is off until picked, and what is picked is kept", async () => {
  const r = await open();
  assert.equal(getReadingSoundPrefs().sound, null);
  assert.equal(r.asked.length, 0);
  await r.pick({ sound: "rain", volume: 30 });
  assert.equal(r.heard(), "rain");
  assert.equal(r.asked.at(-1)!.volume, 0.3);
  assert.deepEqual(JSON.parse(localStorage.getItem("harbor.reading.sounds.v1")!), {
    sound: "rain",
    volume: 30,
  });
  await r.pick({ sound: null });
  assert.equal(r.heard(), null);
  await r.close();
});

test("goes quiet for a video, for the player and for read-aloud, and comes back", async () => {
  const r = await open();
  await r.pick({ sound: "fire" });
  const v = video(false);
  assert.equal(r.heard(), "fire");
  v.set(true);
  assert.equal(r.heard(), null);
  v.set(false);
  assert.equal(r.heard(), "fire");

  setPlaybackStatus("playing");
  assert.equal(r.heard(), null);
  setPlaybackStatus("paused");
  assert.equal(r.heard(), "fire");
  setPlaybackStatus("idle");

  await r.aloud(true);
  assert.equal(r.heard(), null);
  await r.aloud(false);
  assert.equal(r.heard(), "fire");
  v.element.remove();
  await r.close();
  assert.equal(r.heard(), null, "closing the reader ends it");
});

test("moving art and silent videos do not stop it, a video taken away lets it back", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const r = await open();
  await r.pick({ sound: "cafe" });
  const art = video();
  markAmbientVideo(art.element);
  const silent = video();
  silent.element.muted = true;
  t.mock.timers.tick(1_000);
  assert.equal(r.heard(), "cafe");
  const loud = video();
  t.mock.timers.tick(1_000);
  assert.equal(r.heard(), null);
  loud.element.remove();
  t.mock.timers.tick(1_000);
  assert.equal(r.heard(), "cafe");

  // Another page of Pier over the reader.
  r.layer.setAttribute("data-layer-inactive", "");
  t.mock.timers.tick(1_000);
  assert.equal(r.heard(), null);
  art.element.remove();
  silent.element.remove();
  await r.close();
});

test("two readers share one sound: either may be heard, and any voice makes it quiet", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const book = await open();
  await book.pick({ sound: "rain" });
  const manga = await open(book.asked, book.through);
  book.layer.setAttribute("data-layer-inactive", "");
  t.mock.timers.tick(1_000);
  const from = book.asked.length;
  t.mock.timers.tick(10_000);
  assert.ok(
    book.asked.slice(from).every((wish) => wish.sound === "rain" && !wish.hold),
    "a book put aside must not quiet the manga on screen",
  );
  await book.aloud(true);
  t.mock.timers.tick(2_000);
  assert.equal(book.heard(), null, "the book put aside is still read aloud");
  await book.aloud(false);

  const before = book.asked.length;
  await book.close();
  t.mock.timers.tick(5_000);
  assert.ok(book.asked.slice(before).every((wish) => wish.sound === "rain" && !wish.hold));
  await manga.close();
  assert.equal(book.heard(), null);
  t.mock.timers.tick(5_000);
  assert.equal(book.asked.at(-1)!.sound, null, "nothing is kept once no reader is open");
});

test("a reader opened right after another keeps the sound that was made", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const first = await open();
  await first.pick({ sound: "cafe" });
  const from = first.asked.length;
  await first.close();
  t.mock.timers.tick(300);
  const second = await open(first.asked, first.through);
  t.mock.timers.tick(5_000);
  assert.ok(first.asked.slice(from).every((wish) => wish.sound === "cafe"));
  assert.equal(second.heard(), "cafe");
  await second.close();
});

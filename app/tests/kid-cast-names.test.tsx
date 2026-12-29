// The cast window, the top source and the loaded subtitle's note name no file or group to a child
// (BUG 804).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import "./_indexeddb-stub.ts";
import { source } from "./helpers/picker-dom.tsx";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

const { CastMenu } = await import("../src/components/player/cast-menu.tsx");
const { PrimaryCard } = await import("../src/views/play-picker/primary-card.tsx");
const { useSubDrop } = await import("../src/views/player/hooks/use-sub-drop.ts");

const none = () => {};
const track = (id: string, kind: string, more: object) => ({
  ...{ id, kind, label: `Track ${id}`, selected: id === "1" },
  ...more,
});
const GROUP = /TWO/;
const text = () => document.body.textContent ?? "";

for (const kept of ["Pier", "Nuvio"] as const) {
  test(`the cast window names tracks and a picked file without the file's words, ${kept}`, async () => {
    twoPeople(kept);
    const panel = {
      audioTracks: [
        track("1", "audio", { lang: "eng", title: "TWO rip", channelCount: 6 }),
        track("2", "audio", { lang: "eng", title: "Commentary by TWO", channelCount: 2 }),
      ],
      subtitleTracks: [
        track("3", "subtitle", { lang: "eng", title: "English [TWO]" }),
        track("4", "subtitle", { lang: "eng", title: "TWO forced", forced: true }),
      ],
      ...{ audioChoice: "2", subtitleChoice: "file", subtitleFileName: "Boats-TWO.srt" },
      ...{ burnSubs: true, preview: null, previewBusy: false, caps: null, device: null },
      ...{ casting: false, applying: false, stats: null },
      ...{ onAudioChoice: none, onSubtitleChoice: none, onAddSubtitleFile: none, onBurnSubs: none },
    };
    const menu = {
      ...{ open: true, anchor: null, hasActiveSub: true, burnSubsOnTv: true, openWithSettings: true },
      ...{ onClose: none, onPick: none, setBurnSubsOnTv: none, panel },
    };
    const close = await mount(<CastMenu {...(menu as never)} />);
    const options = () => [...document.querySelectorAll("option")].map((one) => one.textContent);
    try {
      await wait(50);
      assert.ok(options().includes("Boats-TWO.srt"), "a grown-up reads them as before");
      assert.equal(options().filter((one) => GROUP.test(one!)).length, 8);
      await open("Sam");
      await wait(50);
      assert.doesNotMatch(document.body.innerHTML, GROUP);
      for (const name of ["English", "English 2 · Forced", "Subtitle"])
        assert.equal(options().filter((one) => one === name).length, 2, name);
      assert.ok(options().includes("English 2 · Commentary · Stereo"));
      await open("Alex");
      await wait(50);
      assert.equal(options().filter((one) => GROUP.test(one!)).length, 8);
    } finally {
      await close();
    }
  });
}

test("the key for the cast window does nothing for a child, whose bar has no such button", () => {
  const player = readFileSync(new URL("../src/views/player.tsx", import.meta.url), "utf8");
  assert.match(player, /onCast: isKid \? undefined : \(\) => cast\.openCastMenu\(null\)/);
});

test("the top source shows a child no release group", async () => {
  twoPeople("Pier");
  const stream = source("Paper.Boats.2011.1080p.BluRay.x264-TWO.mkv", {
    releaseGroup: "TWO",
    releaseGroupNormalized: "TWO",
  });
  const card = {
    ...{ meta: { id: "tt901", type: "movie", name: "Paper Boats" }, stream, debrids: [] },
    ...{ addonLogo: null, resolving: false, queued: false, inSession: false },
    ...{ onPlay: none, onCache: none },
  };
  const close = await mount(<PrimaryCard {...(card as never)} />);
  try {
    await wait(50);
    assert.match(text(), GROUP);
    await open("Sam");
    await wait(50);
    assert.match(text(), /1080p/);
    assert.doesNotMatch(document.body.innerHTML, GROUP);
  } finally {
    await close();
  }
});

test("a subtitle file dropped on the player is not named to a child", async () => {
  twoPeople("Pier");
  let drop: number | undefined;
  mockWindows("main");
  mockIPC((command, args) => {
    const { event, handler } = (args ?? {}) as { event?: string; handler?: number };
    if (command === "plugin:event|listen" && event === "tauri://drag-drop") drop = handler;
    return 1;
  });
  const player = { current: { addSubtitle: async () => true } } as never;
  function Note() {
    return <p>{useSubDrop(player, "tt901", "tt901")}</p>;
  }
  const close = await mount(<Note />);
  const dropped = async () => {
    const payload = { paths: ["/films/Boats-TWO.srt"], position: { x: 1, y: 1 } };
    const { runCallback } = (window as never as { __TAURI_INTERNALS__: any }).__TAURI_INTERNALS__;
    await act(async () => runCallback(drop, { event: "tauri://drag-drop", id: 1, payload }));
    await wait(50);
  };
  try {
    await wait(50);
    assert.ok(drop !== undefined);
    await dropped();
    assert.equal(text(), "Loaded Boats-TWO.srt");
    await open("Sam");
    await dropped();
    assert.equal(text(), "Loaded Subtitle");
  } finally {
    await close();
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  }
});

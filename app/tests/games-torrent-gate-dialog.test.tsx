import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { act } from "react";
import type { Root } from "react-dom/client";

const HASH = "08ada5a7a6183aae1e09d831df6748d566095a10";
const MAGNET = `magnet:?xt=urn:btih:${HASH}`;
const DEBRID_ONLY =
  "Torrents only play through your debrid service, so nobody sharing the file sees your IP address.";
const dom = new JSDOM('<div id="root"></div>', {
  url: "https://fixture.invalid",
  pretendToBeVisual: true,
});
const calls: { command: string; args: any }[] = [];
Object.assign(dom.window, {
  matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
  isTauri: true,
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    invoke: async (command: string, args: any) => {
      calls.push({ command, args });
      if (command === "games_download_locations") return { drives: [], selected: null };
      if (command !== "games_inspect_torrent") return null;
      return {
        token: "t",
        name: "Night garden",
        infoHash: HASH,
        totalBytes: 10,
        pieceLength: 32768,
        private: false,
        files: [{ index: 0, path: "a.bin", bytes: 10 }],
      };
    },
    transformCallback: () => 0,
  },
});
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
Object.assign(globalThis, {
  isTauri: true,
  window: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  matchMedia: (dom.window as any).matchMedia,
  Element: dom.window.Element,
  Node: dom.window.Node,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  KeyboardEvent: dom.window.KeyboardEvent,
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
});

// React looks at the page when it loads.
const { createRoot } = await import("react-dom/client");
const { GameTorrentDialog } = await import("../src/views/games/game-torrent-dialog.tsx");
const { GameSourceLinkScope } = await import("../src/views/games/game-source-links.tsx");
const { SourceMagnetDebrid } = await import("../src/views/games/game-source-magnet.tsx");
const { ConfirmActionModal } = await import("../src/components/confirm-action-modal.tsx");
const { forgetDirectYes } = await import("../src/lib/torrent/direct-gate.ts");

let root: Root | null = null;
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 30))));
const text = () => document.body.textContent ?? "";
const button = (name: RegExp) =>
  [...document.querySelectorAll("button")].filter((one) => name.test(one.textContent ?? "")).at(-1);
async function press(name: RegExp) {
  const one = button(name);
  assert.ok(one && !one.disabled, `${name} in ${text()}`);
  act(() => one.click());
  await settle();
}
const inspected = () => calls.filter((one) => one.command === "games_inspect_torrent").length;

async function show(settings: object, source: string, keys: object, kid = false) {
  act(() => root?.unmount());
  localStorage.clear();
  forgetDirectYes();
  localStorage.setItem("harbor.settings", JSON.stringify(settings));
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: kid ? "k" : "p", profiles: [{ id: "p", isPrimary: true }, { id: "k", kid: {} }] }),
  );
  calls.length = 0;
  const seen = { settings: 0, closed: 0, begun: 0 };
  const torrents = { profile: "p", available: true, draftReview: false, begin: () => seen.begun++ };
  const downloads = { profile: "p", available: true, busy: [], records: [], error: "", torrents, dismissError() {} };
  const openSettings = () => seen.settings++;
  root = createRoot(document.getElementById("root")!);
  const body =
    source === "choice" ? (
      <SourceMagnetDebrid
        link={{ url: MAGNET, title: "Night garden", kind: "magnet" }}
        downloads={downloads as never}
        keys={keys}
        openSettings={openSettings}
        onDone={() => seen.closed++}
      />
    ) : (
      <GameTorrentDialog
        torrents={torrents as never}
        source={source}
        keys={keys}
        openSettings={openSettings}
        onClose={() => seen.closed++}
      />
    );
  act(() =>
    root!.render(
      <>
        <GameSourceLinkScope downloads={downloads as never} keys={keys} openSettings={openSettings} profile="p" active>
          {body}
        </GameSourceLinkScope>
        <ConfirmActionModal />
      </>,
    ),
  );
  await settle();
  return seen;
}

test("a blocked magnet says why, isn't reviewed and goes on through debrid", async () => {
  await show({ neverWithoutDebrid: true, rdKey: "k" }, MAGNET, { rd: "k" });
  assert.ok(text().includes(DEBRID_ONLY));
  assert.equal(button(/^Review/), undefined);
  await press(/^Download via Debrid$/);
  assert.equal(button(/^Download via Debrid$/)?.getAttribute("aria-pressed"), "true");
  assert.equal(inspected(), 0);
});

test("without a service it offers to connect one, but not to a child", async () => {
  const seen = await show({ neverWithoutDebrid: true }, MAGNET, {});
  assert.ok(text().includes(DEBRID_ONLY));
  await press(/^Connect debrid service$/);
  assert.equal(seen.settings, 1);
  await show({}, MAGNET, {}, true);
  assert.ok(text().includes("This can't be downloaded right now. Ask a grown-up."));
  assert.equal(button(/^Connect debrid|^Review/), undefined);
});

test("with debrid linked a review asks first", async () => {
  await show({ rdKey: "k" }, MAGNET, { rd: "k" });
  await press(/^Review/);
  assert.ok(text().includes("Playing without debrid lets other people sharing this file see your IP address."));
  await press(/^Cancel$/);
  assert.equal(inspected(), 0);
  await press(/^Review/);
  await press(/^Use torrent$/);
  assert.equal(inspected(), 1);
  assert.ok(text().includes("Night garden"));
});

test("a torrent file is read, but not downloaded when that isn't allowed", async () => {
  await show({ torrentsDisabled: true, rdKey: "k" }, "/one/game.torrent", { rd: "k" });
  assert.ok(text().includes("Torrents are off in Settings."));
  await press(/^Review/);
  assert.equal(inspected(), 1);
  assert.equal(button(/^Download files$/), undefined);
  assert.ok(button(/^Download via Debrid$/));
});

test("the choice for a file starts at debrid and keeps the direct way shut", async () => {
  const tab = (name: string) =>
    [...document.querySelectorAll("[aria-pressed]")].find((one) => one.textContent === name)!;
  const go = () => document.querySelector<HTMLButtonElement>("footer .games-button-primary");
  await show({ rdKey: "k" }, "choice", { rd: "k" });
  assert.equal(tab("Download via Debrid").getAttribute("aria-pressed"), "true");
  await show({ neverWithoutDebrid: true }, "choice", {});
  assert.ok(button(/^Connect debrid service$/));
  assert.ok(text().includes(DEBRID_ONLY));
  act(() => (tab("Download in Pier") as HTMLElement).click());
  assert.ok(text().includes(DEBRID_ONLY));
  assert.equal(go()?.disabled, true);
  const seen = await show({}, "choice", {});
  assert.equal(tab("Download in Pier").getAttribute("aria-pressed"), "true");
  act(() => go()?.click());
  assert.equal(seen.begun, 1);
});

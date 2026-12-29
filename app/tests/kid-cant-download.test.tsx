// A child whose download fails is told to ask, wherever it is shown, without the reason (BUG 751).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

const REASON = "Real-Debrid answered 503";
Object.assign(window, {
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 1,
    invoke: async (name: string) => {
      if (name.startsWith("start_") || /download_(video|start|file$)/.test(name))
        throw new Error(REASON);
      return /^(dvr|storage)_/.test(name) ? [] : null;
    },
  },
});
window.HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {} }) as never;
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });

const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { ContextMenuProvider } = await import("../src/lib/context-menu.tsx");
const { DvrProvider } = await import("../src/lib/dvr/provider.tsx");
const { DownloadsButton } = await import("../src/components/downloads-popover.tsx");
const { BpDownloads } = await import("../src/views/big-picture/downloads/bp-downloads.tsx");
const { DebridStopModal } = await import("../src/components/debrid-stop-modal.tsx");
const { answerDebridStop, askDebridStop } = await import("../src/lib/debrid/stop-prompt.ts");
const { downloadActionProblem } = await import("../src/lib/debrid/stopped.ts");
const { notifTitle } = await import("../src/components/notification-center/notification-rows.tsx");
const { playError, translatePickerError } =
  await import("../src/views/play-picker/picker-utils.ts");
const { downloadsSnapshot, enqueueDownload } =
  await import("../src/lib/download/downloads-store.ts");

const ASK = "This can't be downloaded right now. Ask a grown-up.";
const PLAY = "This can't be played right now. Ask a grown-up.";
const same = (text: string) => text;
const page = () => document.body.textContent ?? "";
const views = (
  <AuthProvider>
    <TogetherProvider>
      <ViewProvider>
        <ContextMenuProvider>
          <DvrProvider>
            <DownloadsButton />
            <BpDownloads />
            <DebridStopModal />
          </DvrProvider>
        </ContextMenuProvider>
      </ViewProvider>
    </TogetherProvider>
  </AuthProvider>
);

test("the lists of downloads and the question about debrid", async () => {
  twoPeople("Pier", { rdKey: "key" });
  await enqueueDownload({
    meta: { id: "tt901", type: "movie", name: "Paper Boats" } as never,
    url: "https://films.example/boats.mkv",
    destinationPath: "/films/boats.mkv",
  }).catch(() => {});
  await wait(100);
  assert.equal(downloadsSnapshot()[0]?.status, "error");
  const close = await mount(views);
  try {
    const popover = document.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    await act(async () => popover.click());
    assert.equal(page().split(REASON).length - 1, 2, "a grown-up reads why in both lists");
    await open("Sam");
    await wait(50);
    assert.equal(page().split(ASK).length - 1, 2, page());
    assert.ok(!page().includes(REASON));
    const stop = { kind: "offline", slug: "rd" };
    const asked = { stop, inVideo: false, canDirect: true, saving: true };
    await act(async () => void askDebridStop(asked as never));
    assert.equal(document.querySelector("[role=dialog] h2")?.textContent, ASK);
    await act(async () => answerDebridStop("close"));
  } finally {
    await close();
  }
});

test("a notice, a button and the list of sources", async () => {
  twoPeople("Pier");
  const close = await mount(<p />);
  const notice = { kind: "local-download-failed", title: "Download failed", body: "x" } as never;
  const failed = new Error(REASON);
  try {
    assert.equal(notifTitle(notice, same), "Download failed");
    assert.equal(downloadActionProblem("retry", failed, same), REASON);
    await open("Sam");
    assert.equal(notifTitle(notice, same), ASK);
    assert.equal(downloadActionProblem("retry", failed, same), ASK);
    assert.equal(downloadActionProblem("play", failed, same), PLAY);
    for (const code of ["provider-failure", "not-cached", "timeout"])
      assert.equal(translatePickerError(same, playError(code), true, true), ASK, code);
  } finally {
    await close();
  }
});

test("every other place that says a download failed asks who reads it", () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
  for (const path of [
    "views/play-picker.tsx",
    "views/detail/episode-download-button.tsx",
    "components/player/transport/download-button.tsx",
    "components/player/episode-panel/index.tsx",
    "components/player/episode-panel/episode-row.tsx",
    "components/player/episode-panel/pre-download-next.tsx",
    "components/notification-center/studio-notification-center.tsx",
  ])
    assert.match(read(path), /downloadProblem\(/, path);
});

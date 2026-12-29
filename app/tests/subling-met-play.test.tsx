// A press on a line of a word's journey plays the film from that line, also a copy on the disk.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";
import type { DownloadItem } from "../src/lib/download/downloads-store.ts";

// The desktop shell answers when a test says so, which is how a slow disk looks.
const there: (() => void)[] = [];
Object.assign(window, {
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 1,
    invoke: (name: string) =>
      /exists|stat|size/.test(name)
        ? new Promise((done) => there.push(() => done(name.includes("size") ? 5000 : true)))
        : Promise.resolve(null),
  },
});

const film: DownloadItem = {
  id: "one",
  metaId: "tt0111161",
  title: "The Film",
  season: null,
  episode: null,
  path: "/films/film.mkv",
  status: "done",
  startedAt: 1,
} as DownloadItem;

// The animation player draws once as it loads.
Object.assign(document.createElement("canvas").constructor.prototype, {
  getContext: () => ({ fillRect() {} }),
});
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
// In its page the file goes along as it is; here the player alone is looked at.
twoPeople("Pier", { animeSourceSwitch: false });
localStorage.setItem("harbor.downloads.v1", JSON.stringify([film]));

const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { PlayPicker } = await import("../src/views/play-picker.tsx");

let playing: { startPositionMs?: number; startAsked?: boolean } | null = null;
function Probe() {
  playing = useView().player;
  return null;
}
// The providers keep their clocks running.
after(() => setTimeout(() => process.exit(), 100));

test("the copy on the disk starts at the asked moment", async () => {
  await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <Probe />
          <PlayPicker
            meta={{ id: film.metaId, type: "movie", name: "The Film" }}
            startAtMs={95500}
          />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  for (let step = 0; step < 4; step++) {
    await wait(150);
    await act(async () => there.forEach((go) => go()));
  }
  const row = [...document.querySelectorAll("button")].find((one) =>
    /film\.mkv|On your disk|The Film/.test(one.textContent ?? ""),
  );
  assert.ok(row, document.body.textContent ?? "");
  await act(async () => row.click());
  await wait(300);
  if (!playing) {
    // The question which subtitles to use comes in between.
    const start = [...document.querySelectorAll("button")].find((one) =>
      /^(Play|Start|Continue)/.test(one.textContent ?? ""),
    );
    await act(async () => start?.click());
    await wait(300);
  }
  assert.equal(playing?.startPositionMs, 95500, document.body.textContent ?? "");
  assert.equal(playing?.startAsked, true);
});

import assert from "node:assert/strict";
import test from "node:test";
import type { ReactNode } from "react";
import { act, renderElement } from "./helpers/picker-dom.tsx";

class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
/** Everything is on screen. */
class Sight extends Watcher {
  constructor(private seen: IntersectionObserverCallback) {
    super();
  }
  override observe(target?: Element) {
    const entry = { target, isIntersecting: true, intersectionRatio: 1 };
    queueMicrotask(() => this.seen([entry as IntersectionObserverEntry], this as never));
  }
}
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Sight });
Object.assign(window, { ResizeObserver: Watcher, IntersectionObserver: Sight });

const song = { id: "song-1", connectorId: "local", title: "Low Tide", artist: "Harbor Lights" };
const playlist = {
  id: "mine",
  name: "Evening",
  createdAt: "1",
  updatedAt: "2",
  tracks: [] as (typeof song)[],
};
/** What the pretend computer answers. Anything else fails with "Not here". */
const answers = new Map<string, (args: any) => unknown>();
Object.defineProperty(window, "__TAURI_INTERNALS__", {
  configurable: true,
  value: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    invoke: async (command: string, args: unknown) => {
      const answer = answers.get(command);
      if (!answer) throw new Error("Not here");
      return answer(args);
    },
    transformCallback: () => 0,
  },
});

/** The pretend internet. Nothing here may reach the real one. */
let online: ((body: string) => Response) | null = null;
globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
  if (!online) throw new TypeError("Failed to fetch");
  return online(String(init?.body));
}) as typeof fetch;
window.fetch = globalThis.fetch;

const { t } = await import("../src/lib/i18n/index.ts");
const { ListToastHost } = await import("../src/components/lists/list-toast.tsx");
const { pinMusicPlaylist, unpinMusicPlaylist } =
  await import("../src/lib/music/pinned-playlists.ts");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { pinnedPlaylistsBand } = await import("../src/views/music/music-pinned-playlists.tsx");

const wait = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));
const told = () => document.querySelector("[role=alert], [role=status]")?.textContent ?? "";
const clickText = (text: string) =>
  act(() => {
    const button = [...document.querySelectorAll<HTMLElement>("button")].find(
      (one) => one.textContent?.trim() === text,
    );
    assert.ok(button, `no button "${text}"`);
    button.click();
  });

/** What the pages find around them in the app. */
const AppAround = ({ children }: { children: ReactNode }) => (
  <ProfilesProvider>
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>{children}</ViewProvider>
      </TogetherProvider>
    </AuthProvider>
  </ProfilesProvider>
);

async function menuOf(name: string): Promise<void> {
  await act(() => {
    const card = [...document.querySelectorAll<HTMLElement>("button")].find((one) =>
      one.textContent?.includes(name),
    );
    assert.ok(card, `no card "${name}"`);
    card.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
}

test("the menu of a pinned playlist says what went wrong, and that an import is done", async () => {
  const band = pinnedPlaylistsBand({
    t,
    openLibrary() {},
    playTrack: () => assert.fail("nothing to play"),
  } as unknown as Parameters<typeof pinnedPlaylistsBand>[0]);
  pinMusicPlaylist({ id: "mine", name: "Evening", artwork: [] });
  pinMusicPlaylist({ id: "spotify:playlist:1", name: "Driving", artwork: [], spotify: true });
  const page = await renderElement(
    <AppAround>
      {band.render("Pinned")}
      <ListToastHost />
    </AppAround>,
  );
  try {
    await wait();
    answers.set("music_list_playlists", () => [playlist]);
    await menuOf("Evening");
    await clickText(t("music.play"));
    await wait();
    assert.equal(told(), t("music.row.emptyRow"));

    answers.set("music_list_playlists", () => {
      throw new Error("The library is busy");
    });
    await menuOf("Evening");
    await clickText(t("music.m3u.export"));
    await wait();
    assert.equal(told(), "The library is busy");

    await menuOf("Driving");
    await clickText(t("music.spotifyLibrary.import"));
    await wait();
    assert.equal(told(), t("music.spotifyLibrary.error"));

    answers.set("music_spotify_library_page", () => ({
      tracks: [song],
      skipped: 0,
      nextOffset: null,
      playlists: [],
    }));
    answers.set("music_create_playlist", () => ({ ...playlist, id: "new", name: "Driving" }));
    answers.set("music_add_tracks_to_playlist", () => ({
      ...playlist,
      id: "new",
      name: "Driving",
      tracks: [song],
    }));
    await menuOf("Driving");
    await clickText(t("music.spotifyLibrary.import"));
    await wait();
    assert.equal(told(), t("music.spotifyLibrary.imported", { count: 1, name: "Driving" }));
  } finally {
    unpinMusicPlaylist("mine");
    unpinMusicPlaylist("spotify:playlist:1");
    await page.unmount();
  }
});

test("a logo that is not a picture says so", async () => {
  const { LogoPicker } = await import("../src/views/settings/theme-panel/logo-picker.tsx");
  // jsdom draws no pictures: every file is one it cannot read.
  const decode = window.HTMLImageElement.prototype.decode;
  window.HTMLImageElement.prototype.decode = () => Promise.reject(new Error("broken"));
  Object.assign(globalThis, {
    Image: window.Image,
    FileReader: window.FileReader,
    File: window.File,
  });
  const page = await renderElement(<LogoPicker />);
  try {
    const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", {
      value: [new window.File(["words"], "logo.png", { type: "image/png" })],
    });
    await act(() => void input.dispatchEvent(new window.Event("change", { bubbles: true })));
    await wait();
    assert.equal(told(), t("Couldn't read that image. Try a different file."));
  } finally {
    window.HTMLImageElement.prototype.decode = decode;
    await page.unmount();
  }
});

test("a change AniList does not take is put back with a word", async () => {
  const [{ AnilistProvider }, { setSession }, tab] = await Promise.all([
    import("../src/lib/anilist/provider.tsx"),
    import("../src/lib/anilist/session.ts"),
    import("../src/views/library/anilist-tab.tsx"),
  ]);
  const entry = {
    id: 5,
    status: "CURRENT",
    progress: 3,
    score: 0,
    media: {
      id: 9,
      idMal: null,
      title: { userPreferred: "Tideline" },
      coverImage: {},
      format: "TV",
      episodes: 12,
    },
  };
  const lists = [{ name: "Watching", status: "CURRENT", entries: [entry] }];
  online = (body) =>
    body.includes("MediaListCollection")
      ? Response.json({ data: { MediaListCollection: { lists } } })
      : new Response("{}", { status: 500 });
  const session = { accessToken: "t", createdAt: 1, expiresAt: 9e12, userId: 1, userName: "Sam" };
  const page = await renderElement(
    <AppAround>
      <AnilistProvider>
        <tab.AnilistTab />
        <ListToastHost />
      </AnilistProvider>
    </AppAround>,
  );
  try {
    await act(() => setSession(session as never));
    await wait();
    const more = () =>
      document.querySelector<HTMLButtonElement>(`button[aria-label="${t("Increase progress")}"]`)!;
    assert.ok(more(), document.body.textContent ?? "");
    await act(() => more().click());
    await wait();
    assert.match(document.body.textContent ?? "", /3 \/ 12/);
    assert.equal(told(), t("Could not save. Try again."));
  } finally {
    online = null;
    await page.unmount();
  }
});

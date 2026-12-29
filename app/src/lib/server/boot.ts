// The first script of the server version (`vite build --mode server`). It brings what is saved on
// the server, puts the storage and the network of the server in place, and then starts the app.
import "@/lib/older-browsers";
import { clipboardForHttp } from "./clipboard";
import { serverFetch } from "./fetch";
import { nameFrames } from "./frames";
import { serverImages } from "./image";
import { callServer, onSignedOut, type ServerCan } from "./info";
import { tell } from "./notice";
import { addonFetch, ServerSocket } from "./socket";
import { asLocalStorage, ServerStorage, type Items } from "./storage";

type State = {
  rev: number;
  items: Items;
  ticket: string;
  version: string;
  ffmpeg: boolean;
  can?: ServerCan;
};

async function start(): Promise<void> {
  const state = await callServer<State>("/api/state");
  const page = crypto.getRandomValues(new Uint32Array(4)).join("-");
  window.__HARBOR_SERVER__ = {
    page,
    version: state.version,
    ffmpeg: state.ffmpeg,
    can: state.can,
  };

  const store = new ServerStorage(window.localStorage, page);
  store.fill(state.rev, state.items);
  store.takeUnsent(window.sessionStorage);
  onSignedOut(() => store.keepUnsent(window.sessionStorage));
  const storage = asLocalStorage(store);
  Object.defineProperty(window, "localStorage", { value: storage, configurable: true });
  // What the app keeps and Subling's words are saved apart, so each says what became of it.
  let mine: string | null = null;
  let words: string | null = null;
  const say = () => tell(mine ?? words);
  store.onTrouble = (text) => {
    mine = text;
    say();
  };
  window.addEventListener("harbor:server-words", (event) => {
    words = (event as CustomEvent<string | null>).detail;
    say();
  });
  store.onChange = (key, oldValue, newValue) => {
    const event = new StorageEvent("storage", { key, oldValue, newValue, url: location.href });
    Object.defineProperty(event, "storageArea", { value: storage });
    window.dispatchEvent(event);
  };

  const socket = new ServerSocket(page, state.ticket);
  socket.onChange = (change) => store.remote(change);
  socket.onSubling = () => window.dispatchEvent(new Event("harbor:server-subling"));
  socket.onNotice = (notice) =>
    window.dispatchEvent(new CustomEvent(`harbor:server-${notice.t}`, { detail: notice }));
  socket.onHello = async (rev) => {
    socket.onSubling();
    // What was saved or recorded while the line was down.
    socket.onNotice({ t: "saved", event: "changed" });
    socket.onNotice({ t: "recordings", event: "changed" });
    await store.catchUp(rev, async () =>
      callServer<State>("/api/state", undefined, { signal: AbortSignal.timeout(120_000) }),
    );
  };
  socket.connect();
  const native = window.fetch.bind(window);
  window.fetch = serverFetch(native, socket);
  window.__HARBOR_SERVER__.addonFetch = addonFetch(socket);
  window.__HARBOR_SERVER__.remote = socket.remote;
  window.__HARBOR_SERVER__.images = serverImages(window.fetch.bind(window), addonFetch(socket));
  const { sendToGitHubWith } = await import("@/lib/cloud/send");
  sendToGitHubWith(serverFetch(native, socket, true));
  document.documentElement.dataset.inBrowser = "";
  nameFrames();
  clipboardForHttp();

  const { keepOpeningHere } = await import("@/lib/opening");
  window.addEventListener("pagehide", () => {
    keepOpeningHere();
    store.closing = true;
    store.flush();
  });
  window.addEventListener("pageshow", () => {
    store.closing = false;
  });
  window.addEventListener("online", () => socket.wake());
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) return void store.save();
    socket.wake();
    // The settings changed on another device while nobody looked at this page. The app reads them
    // when it starts, so start again, unless that would interrupt something.
    if (!store.settingsMoved || document.querySelector("video") || isTyping()) return;
    await store.save();
    location.reload();
  });

  await import("@/boot-artwork");
  await import("@/main");
  const { keepServerAddons } = await import("./new-episodes");
  keepServerAddons();
}

function isTyping(): boolean {
  const at = document.activeElement;
  return at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement;
}

start().catch((error) => {
  console.error("[harbor-server]", error);
  tell(
    error instanceof TypeError
      ? "The server can't be reached. Check that it is on, then reload this page."
      : `Pier could not start: ${(error as Error).message}`,
  );
});

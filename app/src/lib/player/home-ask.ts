import { listen } from "@tauri-apps/api/event";
import { useSyncExternalStore } from "react";
import { castIsHeldBy } from "@/lib/cast-ownership";
import { isListed } from "@/lib/iptv/listed";
import type { PlayerBridge, PlayerSource } from "./bridge";
import { splitJoined } from "./exo-video";
import { homeDeviceBehind, tellHomeRules } from "./home-way";
import { getPlaybackPosition } from "./playback-clock";

/** A video waits for this answer before it opens. `go` false leaves it closed. */
export type HomeAsk = {
  address: string;
  /** The video that waits. */
  url?: string;
  answer: (go: boolean) => void;
};

let asking: HomeAsk | null = null;
const listeners = new Set<() => void>();

function show(next: HomeAsk | null): void {
  asking = next;
  for (const listener of listeners) listener();
}

export function currentHomeAsk(): HomeAsk | null {
  return asking;
}

export function useHomeAsk(): HomeAsk | null {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, currentHomeAsk);
}

/** The relay stopped `url` before a device in the home. `relay` is part of the address it gave. */
export type HomeStop = { url: string; relay: string; address: string };

function onHomeStop(stopped: (stop: HomeStop) => void): () => void {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return () => {};
  const listening = listen<HomeStop>("playback://home-stop", (event) => stopped(event.payload));
  listening.catch(() => {});
  return () => void listening.then((stop) => stop()).catch(() => {});
}

const plain = (url: string) => {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
};

/** Ends a load that was refused: nothing of the video was opened. */
export class NotOpened extends Error {}

/**
 * The player with a check before each video: one from outside that leads to a device in the home
 * opens only after a yes. The question itself is on the player's page.
 */
export function askingFirst(
  bridge: PlayerBridge,
  behind: typeof homeDeviceBehind = homeDeviceBehind,
  onStop: typeof onHomeStop = onHomeStop,
): PlayerBridge {
  const load = bridge.load.bind(bridge);
  const destroy = bridge.destroy.bind(bridge);
  let loads = 0;
  let mine: HomeAsk | null = null;
  let given: PlayerSource | null = null;
  const drop = () => {
    const ask = mine;
    mine = null;
    ask?.answer(false);
  };

  const allowed = (address: string, url: string) =>
    new Promise<boolean>((resolve) => {
      const ask: HomeAsk = {
        address,
        url,
        answer: (yes) => {
          if (mine === ask) mine = null;
          if (asking === ask) show(null);
          resolve(yes);
        },
      };
      mine = ask;
      show(ask);
    });

  const partsOf = (url: string) => {
    const joined = splitJoined(url);
    return joined ? [joined.video, joined.sound] : [url];
  };

  const open = async (src: PlayerSource) => {
    const at = ++loads;
    given = null;
    drop();
    for (const part of partsOf(src.url)) await tellHomeRules(part);
    if (at !== loads) return;
    // Many of the lists somebody added allow one connection at a time.
    const parts = isListed(src.url) ? [] : partsOf(src.url);
    for (const part of parts) {
      const address = await behind(part, src.headers);
      if (at !== loads) return;
      if (!address) continue;
      const go = await allowed(address, src.url);
      if (at !== loads) return;
      if (!go) throw new NotOpened("leads to a device in the home");
    }
    given = src;
    await load(src);
  };

  // A site that behaved when it was looked at and sent the player home afterwards.
  const stopListening = onStop(({ url, relay, address }) => {
    const src = given;
    const about = (part: string) => part.includes(relay) || plain(part) === plain(url);
    // A cast has an error of its own.
    if (!src || mine || castIsHeldBy("video") || !partsOf(src.url).some(about)) return;
    const at = loads;
    const sec = getPlaybackPosition();
    void allowed(address, src.url).then((go) => {
      if (!go || at !== loads) return;
      const there = !src.isLive && sec > 0.5 ? { startAtSec: sec } : {};
      void bridge.load({ ...src, ...there });
    });
  });

  bridge.load = (src) => {
    const opened = open(src);
    // Some callers don't look at what became of it.
    opened.catch(() => {});
    return opened;
  };
  bridge.destroy = () => {
    loads += 1;
    given = null;
    stopListening();
    drop();
    destroy();
  };
  return bridge;
}

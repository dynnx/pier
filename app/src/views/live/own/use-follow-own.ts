import { useEffect } from "react";
import { useKidLimit } from "@/lib/kids-age";
import { knownTime } from "@/lib/cloud/clock";
import { useMediaFavorites } from "@/lib/media-favorites";
import { followed } from "@/lib/own-channels/build";
import { forAge, lookUpWith, sourceTitles } from "@/lib/own-channels/look-up";
import { ownChannel, saveOwnChannel, useOwnChannels } from "@/lib/own-channels/store";
import { useSettings } from "@/lib/settings";

/** A list that can't be looked up is left alone for this long. */
const AGAIN_MS = 3_600_000;
const tried = new Map<string, number>();

/** While Live TV is open, channels made from a list take over what changed in it. */
export function useFollowOwn(active: boolean): void {
  const channels = useOwnChannels();
  const { items } = useMediaFavorites();
  const { settings } = useSettings();
  const age = useKidLimit();
  const key = settings.tmdbKey ?? "";
  const ids = channels.map((channel) => channel.id).join();

  useEffect(() => {
    if (!active || !ids || navigator.onLine === false) return;
    const stop = new AbortController();
    void (async () => {
      for (const id of ids.split(",")) {
        const channel = ownChannel(id);
        const now = knownTime(Date.now());
        if (!channel || now - (tried.get(id) ?? 0) < AGAIN_MS) continue;
        const held = sourceTitles(channel.source, items.values());
        const titles = held && (await forAge(held, key, age));
        if (stop.signal.aborted) return;
        tried.set(id, now);
        const next = await followed(channel, titles, now, lookUpWith(key), stop.signal);
        if (stop.signal.aborted) {
          tried.delete(id);
          return;
        }
        // Changed here or on another device in the meantime: that one counts.
        if (next && ownChannel(id)?.at === channel.at) saveOwnChannel(next);
      }
    })().catch(() => {});
    return () => stop.abort();
  }, [active, ids, items, key, age]);
}

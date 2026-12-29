import { useEffect, useRef, useSyncExternalStore } from "react";
import { emitPlaybackToast } from "@/components/lists/list-toast";
import { getDebridStop, subscribeDebridStop } from "@/lib/debrid/stop-prompt";
import { useT } from "@/lib/i18n";
import { slotTitle } from "@/lib/own-channels/guide";
import { openTune, slotOf } from "@/lib/own-channels/open";
import { ownChannel } from "@/lib/own-channels/store";
import { giveUp, nextOn, type OwnTune } from "@/lib/own-channels/tune";
import { useView } from "@/lib/view";

/** Sources can still turn up right after a search looked empty. */
const SURE_MS = 1500;

/** `leave`: closes what `exitPlayback` doesn't reach, the TV's own page of sources. */
export function useGoOn(leave?: () => void) {
  const t = useT();
  const { exitPlayback, openPicker } = useView();
  /** Goes on with the next title after one that nothing plays, and says so. */
  return (tune: OwnTune, still?: () => boolean) => {
    const channel = ownChannel(tune.channel);
    const slot = channel && slotOf(channel, tune);
    const next = channel && !giveUp(channel, tune) ? nextOn(channel, tune, Date.now(), true) : null;
    if (!channel || !next) {
      emitPlaybackToast(t("Nothing on {name} plays right now.", { name: tune.name }));
      exitPlayback();
      leave?.();
      return;
    }
    if (slot)
      emitPlaybackToast(
        t("No source plays {title}. The next one starts.", { title: slotTitle(slot) }),
      );
    void openTune(
      channel,
      next,
      (...args) => {
        exitPlayback();
        openPicker(...args);
      },
      still,
    );
  };
}

/**
 * True while a channel leaves a title that nothing plays. Without internet nothing is passed over,
 * nor once debrid stopped and asked the person: the next title would only ask the same again.
 */
export function usePassedOver({
  tune,
  nothing,
  leave,
}: {
  tune: OwnTune | undefined;
  nothing: boolean;
  leave?: () => void;
}): boolean {
  const asking = useSyncExternalStore(subscribeDebridStop, () => getDebridStop().open);
  const asked = useRef(false);
  if (asking && tune) asked.current = true;
  const over = !!tune && nothing && !asked.current && navigator.onLine !== false;
  const now = useGoOn(leave);
  const goOn = useRef(now);
  goOn.current = now;
  const latest = useRef(tune);
  latest.current = tune;
  useEffect(() => {
    if (!over) return;
    let here = true;
    const timer = window.setTimeout(() => {
      if (latest.current) goOn.current(latest.current, () => here);
    }, SURE_MS);
    return () => {
      here = false;
      window.clearTimeout(timer);
    };
  }, [over]);
  return over;
}

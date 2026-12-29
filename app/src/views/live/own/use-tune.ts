import { useCallback, useEffect, useRef, useState } from "react";
import { emitListToast } from "@/components/lists/list-toast";
import { useT } from "@/lib/i18n";
import { openTune } from "@/lib/own-channels/open";
import { ownChannel } from "@/lib/own-channels/store";
import { tuneIn } from "@/lib/own-channels/tune";
import { useView } from "@/lib/view";

/** Looking up a title is mostly instant; only when it is not does it need a word. */
const SLOW_MS = 700;

/** Tunes in to an own channel, unless the person went elsewhere before its title was looked up. */
export function useTune(active: boolean): {
  tune: (id: string, fromStart?: boolean) => void;
  busy: boolean;
} {
  const t = useT();
  const { openPicker } = useView();
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  useEffect(() => {
    if (!active) return;
    return () => {
      asked.current++;
      setBusy(false);
    };
  }, [active]);

  const tune = useCallback(
    (id: string, fromStart = false) => {
      const channel = ownChannel(id);
      const to = channel && tuneIn(channel, Date.now(), fromStart);
      if (!to) return;
      const mine = ++asked.current;
      const still = () => asked.current === mine;
      setBusy(true);
      const slow = window.setTimeout(() => {
        if (still()) emitListToast(t("Tuning in to {name}", { name: channel.name }));
      }, SLOW_MS);
      void openTune(channel, to, openPicker, still).finally(() => {
        window.clearTimeout(slow);
        if (still()) setBusy(false);
      });
    },
    [openPicker, t],
  );
  return { tune, busy };
}

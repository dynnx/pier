import { useEffect, useRef, useState } from "react";
import { engineClosed, installSublingHost } from "@/lib/subling/host";
import { useSettings } from "@/lib/settings";
import { followPierAccount } from "@/lib/subling/account";
import { useSublingEngine, useSublingEngineOn } from "@/lib/subling/tv/engine";
import { followSublingPair } from "@/lib/subling/tv/follow";

/** Subling's background page. Here only while something on screen uses it, or a sign-in comes in. */
export function SublingTvEngine() {
  const on = useSublingEngineOn();
  const [ready, setReady] = useState(false);
  const [joining, setJoining] = useState(false);
  useSublingEngine(joining);
  const { settings, update } = useSettings();
  const latest = useRef({ settings, update });
  latest.current = { settings, update };

  useEffect(
    () =>
      followSublingPair(
        () => latest.current.settings,
        (patch) => latest.current.update(patch),
      ),
    [],
  );

  useEffect(
    () =>
      followPierAccount(false, {
        leaves: true,
        engine: () => {
          setJoining(true);
          return () => setJoining(false);
        },
      }),
    [],
  );

  useEffect(() => {
    if (!on) return;
    installSublingHost();
    setReady(true);
    return () => {
      setReady(false);
      engineClosed();
    };
  }, [on]);

  if (!on || !ready) return null;
  return (
    <iframe
      title="Subling"
      src="/subling/host/tv-engine.html"
      aria-hidden
      tabIndex={-1}
      className="pointer-events-none fixed bottom-0 end-0 h-1 w-1 opacity-0"
    />
  );
}
